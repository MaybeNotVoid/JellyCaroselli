(function () {
    'use strict';

    const ROOT_ATTR = 'data-seerr-home-carousel';
    const TARGET_DAILY_COUNT = 20;
    const STATUS_LABELS = {
        2: { text: 'In attesa', cls: 'shc-badge-pending' },
        3: { text: 'Richiesto', cls: 'shc-badge-processing' },
        4: { text: 'Parziale', cls: 'shc-badge-partial' },
        5: { text: 'Disponibile', cls: 'shc-badge-available' }
    };

    let isRendering = false;
    let renderQueued = false;
    let observer = null;
    const recommendationCache = {};

    function isHomeRoute() {
        const hash = (window.location.hash || '').toLowerCase();
        if (hash.indexOf('seerrfintab=') !== -1) {
            return false;
        }
        return hash === '' || hash === '#' || hash === '#/' || hash.indexOf('#/home') === 0;
    }

    function findHomeSectionsContainer() {
        const activeHomeTab = document.querySelector('#homeTab:not(.hide) .homeSectionsContainer');
        if (activeHomeTab) {
            return activeHomeTab;
        }
        const activePage = document.querySelector('.page:not(.hide) .homeSectionsContainer');
        if (activePage) {
            return activePage;
        }
        return document.querySelector('#homeTab .homeSectionsContainer');
    }

    function getTodayDateString() {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        return yyyy + '-' + mm + '-' + dd;
    }

    function getDaySeed(mediaType) {
        const key = getTodayDateString() + ':' + mediaType;
        let h = 2166136261 >>> 0;
        for (let i = 0; i < key.length; i++) {
            h ^= key.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }

    function createSeededRandom(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0;
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function deterministicShuffle(items, seed) {
        const arr = items.slice();
        const rand = createSeededRandom(seed);
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rand() * (i + 1));
            const tmp = arr[i];
            arr[i] = arr[j];
            arr[j] = tmp;
        }
        return arr;
    }

    function getProviderId(item, key) {
        if (window.seerrFinPlugin && typeof window.seerrFinPlugin.getProviderId === 'function') {
            return window.seerrFinPlugin.getProviderId(item, key);
        }
        const ids = item && (item.ProviderIds || item.providerIds);
        return ids ? (ids[key] || ids[key.toLowerCase()] || null) : null;
    }

    function extractReleaseDate(item) {
        if (!item) {
            return null;
        }
        const rawDate = item.PremiereDate || item.premiereDate || item.ReleaseDate || item.releaseDate || item.FirstAirDate || item.firstAirDate;
        if (rawDate) {
            const str = String(rawDate);
            if (str.indexOf('1970-01-01') === 0 && !item.ProductionYear) {
                return null;
            }
            const parsed = new Date(str);
            if (!isNaN(parsed.getTime())) {
                return parsed;
            }
        }
        const yr = item.ProductionYear || item.productionYear;
        if (yr && Number(yr) > 1900) {
            return new Date(Number(yr), 0, 1);
        }
        return null;
    }

    function extractYear(item) {
        if (item && (item.ProductionYear || item.productionYear)) {
            return String(item.ProductionYear || item.productionYear);
        }
        const dt = extractReleaseDate(item);
        if (dt) {
            return String(dt.getFullYear());
        }
        return '';
    }

    function isAlreadyReleased(item) {
        const now = new Date();
        const currentYear = now.getFullYear();
        const dt = extractReleaseDate(item);
        if (!dt) {
            return false;
        }
        if (dt.getFullYear() > currentYear) {
            return false;
        }
        if (dt.getTime() > now.getTime()) {
            return false;
        }
        return true;
    }

    function getPosterCandidates(item, mediaType, tmdbId, hasTmdbKey) {
        const urls = [];
        function addUrl(u) {
            if (u && typeof u === 'string' && urls.indexOf(u) === -1) {
                urls.push(u);
            }
        }

        if (hasTmdbKey && tmdbId && /^\d+$/.test(String(tmdbId))) {
            addUrl(ApiClient.getUrl('SeerrHomeCarousel/poster/' + mediaType + '/' + tmdbId));
        }

        const tmdbPath = getProviderId(item, 'TmdbPosterPath');
        if (tmdbPath) {
            const norm = tmdbPath.charAt(0) === '/' ? tmdbPath : '/' + tmdbPath;
            addUrl('https://image.tmdb.org/t/p/w600_and_h900_bestv2' + norm);
        }

        if (window.seerrFinPlugin && typeof window.seerrFinPlugin.buildDiscoverPosterUrl === 'function') {
            addUrl(window.seerrFinPlugin.buildDiscoverPosterUrl(item));
        }

        let seerrPoster = getProviderId(item, 'JellyseerrPoster');
        if (seerrPoster) {
            if (seerrPoster.indexOf('http') !== 0) {
                seerrPoster = ApiClient.getUrl(seerrPoster.replace(/^\//, ''));
            }
            addUrl(seerrPoster);
        }

        const backdropPath = getProviderId(item, 'TmdbBackdropPath');
        if (backdropPath) {
            const normB = backdropPath.charAt(0) === '/' ? backdropPath : '/' + backdropPath;
            addUrl('https://image.tmdb.org/t/p/w780' + normB);
        }

        if (!hasTmdbKey && tmdbId && /^\d+$/.test(String(tmdbId))) {
            addUrl(ApiClient.getUrl('SeerrHomeCarousel/poster/' + mediaType + '/' + tmdbId));
        }

        return urls;
    }

    function getStatusInfo(item) {
        const raw = getProviderId(item, 'JellyseerrMediaStatus') || getProviderId(item, 'SeerrStatus');
        const code = raw ? parseInt(raw, 10) : 0;
        return {
            code: code,
            badge: STATUS_LABELS[code] || null
        };
    }

    function fetchJson(path) {
        return ApiClient.ajax({
            url: ApiClient.getUrl(path),
            type: 'GET',
            dataType: 'json'
        });
    }

    function extractItemsList(res) {
        if (!res) {
            return [];
        }
        if (Array.isArray(res.Items)) {
            return res.Items;
        }
        if (Array.isArray(res.items)) {
            return res.items;
        }
        if (Array.isArray(res)) {
            return res;
        }
        return [];
    }

    function fetchReleasedPool(mediaType, source, targetCount, hideAvailable) {
        const seed = getDaySeed(mediaType);
        const endpointPrefix = mediaType === 'tv' ? 'SeerrFin/discover/tv/' : 'SeerrFin/discover/movies/';

        return fetchJson('SeerrHomeCarousel/daily/' + mediaType)
            .catch(function () { return null; })
            .then(function (primaryRes) {
                const primaryItems = extractItemsList(primaryRes);
                if (primaryItems.length >= targetCount) {
                    return primaryItems.slice(0, targetCount);
                }

                const fallbackRequests = [
                    fetchJson(endpointPrefix + 'popular?startIndex=0&limit=40').catch(function () { return null; }),
                    fetchJson(endpointPrefix + 'trending?startIndex=0&limit=40').catch(function () { return null; }),
                    fetchJson(endpointPrefix + 'top-rated?startIndex=0&limit=40').catch(function () { return null; })
                ];

                return Promise.all(fallbackRequests).then(function (responses) {
                    const seen = {};
                    const pool = [];

                    function addCandidate(item) {
                        const tmdbId = getProviderId(item, 'Tmdb') || item.Id;
                        if (!tmdbId || seen[tmdbId]) {
                            return;
                        }
                        if (!isAlreadyReleased(item)) {
                            return;
                        }
                        if (hideAvailable && getStatusInfo(item).code === 5) {
                            return;
                        }
                        seen[tmdbId] = true;
                        pool.push(item);
                    }

                    primaryItems.forEach(addCandidate);
                    responses.forEach(function (res) {
                        extractItemsList(res).forEach(addCandidate);
                    });

                    const shuffled = deterministicShuffle(pool, seed);
                    return shuffled.slice(0, targetCount);
                });
            });
    }

    function openSeerrFinModal(tmdbId, mediaType) {
        if (window.seerrFinModal && typeof window.seerrFinModal.open === 'function') {
            window.seerrFinModal.open(String(tmdbId), mediaType);
            return;
        }
        console.warn('SeerrHomeCarousel • window.seerrFinModal non disponibile. Assicurati che SeerrFin sia attivo.');
    }

    function createCard(item, mediaType, hasTmdbKey, getDragState) {
        const tmdbId = getProviderId(item, 'Tmdb') || item.Id;
        const title = item.Name || item.OriginalTitle || 'Senza titolo';
        const year = extractYear(item);
        const posterCandidates = getPosterCandidates(item, mediaType, tmdbId, hasTmdbKey);
        const statusInfo = getStatusInfo(item);

        const card = document.createElement('div');
        card.className = 'card portraitCard card-hoverable card-withuserdata shc-card';
        card.setAttribute('data-tmdb-id', String(tmdbId));
        card.setAttribute('data-media-type', mediaType);

        const cardBox = document.createElement('div');
        cardBox.className = 'cardBox cardBox-bottompadded';

        const scalable = document.createElement('div');
        scalable.className = 'cardScalable';

        const padder = document.createElement('div');
        padder.className = 'cardPadder cardPadder-portrait';

        const imageContainer = document.createElement('div');
        imageContainer.className = 'cardImageContainer coveredImage cardContent itemAction shc-poster-wrap';

        const fallback = document.createElement('div');
        fallback.className = 'shc-poster-fallback';
        fallback.textContent = title;
        imageContainer.appendChild(fallback);

        if (posterCandidates.length > 0) {
            let candidateIdx = 0;
            const img = document.createElement('img');
            img.className = 'shc-poster-img';
            img.loading = 'lazy';
            img.alt = title;
            img.draggable = false;
            img.src = posterCandidates[0];
            img.addEventListener('error', function () {
                candidateIdx++;
                if (candidateIdx < posterCandidates.length) {
                    img.src = posterCandidates[candidateIdx];
                } else {
                    img.remove();
                }
            });
            imageContainer.appendChild(img);
        }

        if (statusInfo.badge) {
            const badge = document.createElement('span');
            badge.className = 'shc-badge ' + statusInfo.badge.cls;
            badge.textContent = statusInfo.badge.text;
            imageContainer.appendChild(badge);
        }

        const overlay = document.createElement('div');
        overlay.className = 'cardOverlayContainer itemAction';
        const reqBtn = document.createElement('button');
        reqBtn.type = 'button';
        reqBtn.className = 'cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light shc-overlay-btn';
        reqBtn.title = statusInfo.code === 5 ? 'Apri in SeerrFin' : 'Richiedi con SeerrFin';
        reqBtn.innerHTML = '<span class="material-icons cardOverlayButtonIcon">' + (statusInfo.code === 5 ? 'play_arrow' : 'add') + '</span>';
        overlay.appendChild(reqBtn);

        scalable.appendChild(padder);
        scalable.appendChild(imageContainer);
        scalable.appendChild(overlay);

        const footer = document.createElement('div');
        footer.className = 'cardText cardTextCentered cardText-first';
        const titleLink = document.createElement('button');
        titleLink.type = 'button';
        titleLink.className = 'itemAction textActionButton shc-title-btn';
        titleLink.textContent = title;
        titleLink.title = title;
        footer.appendChild(titleLink);

        cardBox.appendChild(scalable);
        cardBox.appendChild(footer);

        if (year) {
            const yearEl = document.createElement('div');
            yearEl.className = 'cardText cardTextCentered cardText-secondary';
            yearEl.textContent = year;
            cardBox.appendChild(yearEl);
        }

        card.appendChild(cardBox);

        card.addEventListener('click', function (e) {
            if (getDragState && getDragState()) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            if (tmdbId) {
                openSeerrFinModal(tmdbId, mediaType);
            }
        });

        return card;
    }

    function attachInteractiveScroll(scroller) {
        let isDown = false;
        let wasDragged = false;
        let startX = 0;
        let scrollLeft = 0;

        scroller.addEventListener('mousedown', function (e) {
            if (e.button !== 0) {
                return;
            }
            isDown = true;
            wasDragged = false;
            startX = e.pageX - scroller.offsetLeft;
            scrollLeft = scroller.scrollLeft;
        });

        scroller.addEventListener('mousemove', function (e) {
            if (!isDown) {
                return;
            }
            const x = e.pageX - scroller.offsetLeft;
            const walk = x - startX;
            if (Math.abs(walk) > 6) {
                wasDragged = true;
                scroller.classList.add('shc-dragging');
                e.preventDefault();
                scroller.scrollLeft = scrollLeft - walk;
            }
        });

        function stopDrag() {
            if (!isDown) {
                return;
            }
            isDown = false;
            scroller.classList.remove('shc-dragging');
            setTimeout(function () {
                wasDragged = false;
            }, 50);
        }

        scroller.addEventListener('mouseup', stopDrag);
        scroller.addEventListener('mouseleave', stopDrag);

        return function () {
            return wasDragged;
        };
    }

    function openJellyfinItem(itemId) {
        if (!itemId) {
            return;
        }
        const serverId = (typeof ApiClient !== 'undefined' && typeof ApiClient.serverId === 'function')
            ? ApiClient.serverId()
            : '';

        if (window.Emby && window.Emby.Page && typeof window.Emby.Page.showItem === 'function') {
            window.Emby.Page.showItem(itemId, serverId);
            return;
        }

        window.location.hash = '#/details?id=' + encodeURIComponent(itemId) + (serverId ? '&serverId=' + encodeURIComponent(serverId) : '');
    }

    function getLocalPosterUrl(item) {
        if (!item || !item.Id) {
            return '';
        }
        const tag = item.ImageTags && item.ImageTags.Primary;
        if (typeof ApiClient.getImageUrl === 'function') {
            try {
                return ApiClient.getImageUrl(item.Id, tag ? { type: 'Primary', maxWidth: 360, tag: tag } : { type: 'Primary', maxWidth: 360 });
            } catch (err) {
                // fallback below
            }
        }
        return ApiClient.getUrl('Items/' + encodeURIComponent(item.Id) + '/Images/Primary?maxWidth=360' + (tag ? '&tag=' + encodeURIComponent(tag) : ''));
    }

    function addWeight(map, key, weight) {
        if (!key) {
            return;
        }
        const k = String(key).trim().toLowerCase();
        if (!k) {
            return;
        }
        map[k] = (map[k] || 0) + weight;
    }

    function fetchUserRecommendationSeeds(userId, mediaType) {
        if (mediaType === 'movie') {
            return Promise.all([
                fetchJson('Users/' + userId + '/Items?IncludeItemTypes=Movie&Recursive=true&Filters=IsPlayed&SortBy=DatePlayed&SortOrder=Descending&Limit=25&Fields=Genres,Tags,Studios,ProviderIds').catch(function () { return null; }),
                fetchJson('Users/' + userId + '/Items?IncludeItemTypes=Movie&Recursive=true&Filters=IsFavorite&Limit=15&Fields=Genres,Tags,Studios,ProviderIds').catch(function () { return null; })
            ]).then(function (results) {
                const recent = extractItemsList(results[0]);
                const favs = extractItemsList(results[1]);
                return mergeSeeds(favs, recent);
            });
        }

        // For TV: include recently played episodes so in-progress series are used as seeds too.
        return Promise.all([
            fetchJson('Users/' + userId + '/Items?IncludeItemTypes=Episode&Recursive=true&Filters=IsPlayed&SortBy=DatePlayed&SortOrder=Descending&Limit=100&Fields=SeriesId').catch(function () { return null; }),
            fetchJson('Users/' + userId + '/Items?IncludeItemTypes=Series&Recursive=true&Filters=IsFavorite&Limit=15&Fields=Genres,Tags,Studios,ProviderIds').catch(function () { return null; }),
            fetchJson('Users/' + userId + '/Items?IncludeItemTypes=Series&Recursive=true&Filters=IsPlayed&SortBy=DatePlayed&SortOrder=Descending&Limit=15&Fields=Genres,Tags,Studios,ProviderIds').catch(function () { return null; })
        ]).then(function (results) {
            const epItems = extractItemsList(results[0]);
            const favSeries = extractItemsList(results[1]);
            const playedSeries = extractItemsList(results[2]);

            const recentSeriesIds = [];
            const seenEpSeries = {};
            epItems.forEach(function (ep) {
                const sid = ep && ep.SeriesId;
                if (sid && !seenEpSeries[sid]) {
                    seenEpSeries[sid] = true;
                    recentSeriesIds.push(sid);
                }
            });

            if (recentSeriesIds.length === 0) {
                return mergeSeeds(favSeries, playedSeries);
            }

            const idsParam = recentSeriesIds.slice(0, 20).join(',');
            return fetchJson('Users/' + userId + '/Items?Ids=' + encodeURIComponent(idsParam) + '&Fields=Genres,Tags,Studios,ProviderIds')
                .catch(function () { return null; })
                .then(function (seriesRes) {
                    const epSeriesMap = {};
                    extractItemsList(seriesRes).forEach(function (s) {
                        if (s && s.Id) {
                            epSeriesMap[s.Id] = s;
                        }
                    });
                    const orderedEpSeries = recentSeriesIds.map(function (id) { return epSeriesMap[id]; }).filter(Boolean);
                    return mergeSeeds(favSeries, orderedEpSeries.concat(playedSeries));
                });
        });
    }

    function mergeSeeds(favorites, recents) {
        const byId = {};
        const list = [];

        favorites.forEach(function (item) {
            if (!item || !item.Id || byId[item.Id]) {
                return;
            }
            const entry = { item: item, weight: 2.0, isFavorite: true };
            byId[item.Id] = entry;
            list.push(entry);
        });

        recents.forEach(function (item, idx) {
            if (!item || !item.Id) {
                return;
            }
            if (byId[item.Id]) {
                byId[item.Id].weight = Math.min(2.6, byId[item.Id].weight + 0.4);
                return;
            }
            const decay = Math.max(0.6, 1.5 - idx * 0.045);
            const entry = { item: item, weight: decay, isFavorite: false };
            byId[item.Id] = entry;
            list.push(entry);
        });

        list.sort(function (a, b) { return b.weight - a.weight; });
        return { list: list.slice(0, 25), idSet: byId };
    }

    function fetchRecommendedLibraryItems(mediaType, targetCount, forceRefresh) {
        const userId = (typeof ApiClient !== 'undefined' && typeof ApiClient.getCurrentUserId === 'function')
            ? ApiClient.getCurrentUserId()
            : null;
        if (!userId) {
            return Promise.resolve([]);
        }

        const cacheKey = userId + ':' + mediaType + ':' + targetCount;
        const cached = recommendationCache[cacheKey];
        if (!forceRefresh && cached && (Date.now() - cached.createdMs) < 5 * 60 * 1000) {
            return Promise.resolve(cached.items);
        }

        const jfType = mediaType === 'tv' ? 'Series' : 'Movie';

        return Promise.all([
            fetchUserRecommendationSeeds(userId, mediaType),
            fetchJson('Users/' + userId + '/Items?IncludeItemTypes=' + jfType + '&Recursive=true&Filters=IsUnplayed&SortBy=CommunityRating,Random&SortOrder=Descending&Limit=250&Fields=Genres,Tags,Studios,ProviderIds,CommunityRating,ProductionYear,PremiereDate').catch(function () { return null; })
        ]).then(function (pair) {
            const seedData = pair[0];
            const seeds = seedData.list;
            const watchedIds = seedData.idSet;
            const candidates = extractItemsList(pair[1]).filter(function (item) {
                return item && item.Id && !watchedIds[item.Id];
            });

            if (candidates.length === 0) {
                return [];
            }

            if (seeds.length === 0) {
                const fallbackSeed = getDaySeed('rec-fallback-' + mediaType + '-' + userId);
                const topPool = deterministicShuffle(candidates.slice(0, Math.min(candidates.length, 40)), fallbackSeed);
                const chosen = topPool.slice(0, targetCount);
                recommendationCache[cacheKey] = { createdMs: Date.now(), items: chosen };
                return chosen;
            }

            const genreWeights = {};
            const studioWeights = {};
            const tagWeights = {};
            let maxGenreWeight = 0;

            seeds.forEach(function (entry) {
                const item = entry.item;
                const w = entry.weight;
                (item.Genres || []).forEach(function (g) {
                    addWeight(genreWeights, g, w);
                    if (genreWeights[String(g).trim().toLowerCase()] > maxGenreWeight) {
                        maxGenreWeight = genreWeights[String(g).trim().toLowerCase()];
                    }
                });
                (item.Studios || []).forEach(function (s) {
                    addWeight(studioWeights, typeof s === 'string' ? s : s && s.Name, w);
                });
                (item.Tags || []).forEach(function (t) {
                    addWeight(tagWeights, t, w);
                });
            });

            const similarSeeds = seeds.slice(0, 5);
            const tmdbSeedMap = {};
            const tmdbSeedIds = [];
            seeds.forEach(function (entry) {
                if (tmdbSeedIds.length >= 6) {
                    return;
                }
                const tid = getProviderId(entry.item, 'Tmdb');
                if (tid && /^\d+$/.test(String(tid)) && !tmdbSeedMap[String(tid)]) {
                    tmdbSeedMap[String(tid)] = entry;
                    tmdbSeedIds.push(String(tid));
                }
            });

            const similarPromise = Promise.all(
                similarSeeds.map(function (entry) {
                    return fetchJson('Items/' + encodeURIComponent(entry.item.Id) + '/Similar?UserId=' + encodeURIComponent(userId) + '&Limit=20&Fields=ProviderIds')
                        .catch(function () { return null; })
                        .then(function (res) {
                            return { seed: entry, items: extractItemsList(res) };
                        });
                })
            );

            const tmdbPromise = tmdbSeedIds.length > 0
                ? fetchJson('SeerrHomeCarousel/tmdb-recommendations/' + mediaType + '?ids=' + encodeURIComponent(tmdbSeedIds.join(',')))
                    .catch(function () { return null; })
                : Promise.resolve(null);

            return Promise.all([similarPromise, tmdbPromise]).then(function (sigPair) {
                const similarByItemId = {};
                (sigPair[0] || []).forEach(function (pack) {
                    const seedEntry = pack.seed;
                    pack.items.forEach(function (simItem) {
                        if (!simItem || !simItem.Id) {
                            return;
                        }
                        const boost = 35 * seedEntry.weight;
                        if (!similarByItemId[simItem.Id] || boost > similarByItemId[simItem.Id].score) {
                            similarByItemId[simItem.Id] = { score: boost, seedName: seedEntry.item.Name || '' };
                        }
                    });
                });

                const tmdbRecByTmdbId = {};
                const recObj = sigPair[1] && (sigPair[1].Recommendations || sigPair[1].recommendations);
                if (recObj && typeof recObj === 'object') {
                    Object.keys(recObj).forEach(function (seedTmdbId) {
                        const seedEntry = tmdbSeedMap[seedTmdbId];
                        if (!seedEntry) {
                            return;
                        }
                        const recIds = recObj[seedTmdbId];
                        if (!Array.isArray(recIds)) {
                            return;
                        }
                        recIds.forEach(function (recId) {
                            const key = String(recId);
                            const boost = 55 * seedEntry.weight;
                            if (!tmdbRecByTmdbId[key] || boost > tmdbRecByTmdbId[key].score) {
                                tmdbRecByTmdbId[key] = { score: boost, seedName: seedEntry.item.Name || '' };
                            }
                        });
                    });
                }

                const dayRand = createSeededRandom(getDaySeed('rec-' + mediaType + '-' + userId));

                const scored = candidates.map(function (item) {
                    let score = 0;
                    let reasonSeed = '';
                    let reasonWeight = 0;

                    const tmdbId = getProviderId(item, 'Tmdb');
                    if (tmdbId && tmdbRecByTmdbId[String(tmdbId)]) {
                        const hit = tmdbRecByTmdbId[String(tmdbId)];
                        score += hit.score;
                        if (hit.score > reasonWeight) {
                            reasonWeight = hit.score;
                            reasonSeed = hit.seedName;
                        }
                    }

                    if (similarByItemId[item.Id]) {
                        const simHit = similarByItemId[item.Id];
                        score += simHit.score;
                        if (simHit.score > reasonWeight) {
                            reasonWeight = simHit.score;
                            reasonSeed = simHit.seedName;
                        }
                    }

                    if (maxGenreWeight > 0 && Array.isArray(item.Genres) && item.Genres.length > 0) {
                        let gSum = 0;
                        item.Genres.forEach(function (g) {
                            gSum += genreWeights[String(g).trim().toLowerCase()] || 0;
                        });
                        score += Math.min(30, (gSum / (maxGenreWeight * item.Genres.length)) * 30);
                    }

                    if (Array.isArray(item.Studios) && item.Studios.length > 0) {
                        let sHits = 0;
                        item.Studios.forEach(function (s) {
                            const name = typeof s === 'string' ? s : s && s.Name;
                            if (name && studioWeights[String(name).trim().toLowerCase()]) {
                                sHits++;
                            }
                        });
                        score += Math.min(12, sHits * 6);
                    }

                    if (Array.isArray(item.Tags) && item.Tags.length > 0) {
                        let tHits = 0;
                        item.Tags.forEach(function (t) {
                            if (t && tagWeights[String(t).trim().toLowerCase()]) {
                                tHits++;
                            }
                        });
                        score += Math.min(10, tHits * 3.5);
                    }

                    if (item.CommunityRating && Number(item.CommunityRating) > 0) {
                        score += Math.min(10, Number(item.CommunityRating));
                    }

                    score += dayRand() * 6;

                    return { item: item, score: score, reasonSeed: reasonSeed };
                });

                scored.sort(function (a, b) { return b.score - a.score; });

                // Light diversification so a single seed title does not dominate the whole carousel
                const result = [];
                const deferred = [];
                const seedUsage = {};
                for (let i = 0; i < scored.length && result.length < targetCount; i++) {
                    const row = scored[i];
                    const rs = row.reasonSeed;
                    if (rs && (seedUsage[rs] || 0) >= 4) {
                        deferred.push(row);
                        continue;
                    }
                    if (rs) {
                        seedUsage[rs] = (seedUsage[rs] || 0) + 1;
                    }
                    result.push(Object.assign({}, row.item, { _shcReasonSeed: rs }));
                }
                for (let i = 0; i < deferred.length && result.length < targetCount; i++) {
                    result.push(Object.assign({}, deferred[i].item, { _shcReasonSeed: deferred[i].reasonSeed }));
                }

                recommendationCache[cacheKey] = { createdMs: Date.now(), items: result };
                return result;
            });
        });
    }

    function createLibraryCard(item, showReason, getDragState) {
        const title = item.Name || item.OriginalTitle || 'Senza titolo';
        const year = extractYear(item);
        const posterUrl = getLocalPosterUrl(item);
        const rating = item.CommunityRating ? Number(item.CommunityRating) : 0;
        const reasonSeed = showReason && item._shcReasonSeed ? String(item._shcReasonSeed) : '';

        const card = document.createElement('div');
        card.className = 'card portraitCard card-hoverable card-withuserdata shc-card';
        card.setAttribute('data-item-id', String(item.Id));

        const cardBox = document.createElement('div');
        cardBox.className = 'cardBox cardBox-bottompadded';

        const scalable = document.createElement('div');
        scalable.className = 'cardScalable';

        const padder = document.createElement('div');
        padder.className = 'cardPadder cardPadder-portrait';

        const imageContainer = document.createElement('div');
        imageContainer.className = 'cardImageContainer coveredImage cardContent itemAction shc-poster-wrap';

        const fallback = document.createElement('div');
        fallback.className = 'shc-poster-fallback';
        fallback.textContent = title;
        imageContainer.appendChild(fallback);

        if (posterUrl) {
            const img = document.createElement('img');
            img.className = 'shc-poster-img';
            img.loading = 'lazy';
            img.alt = title;
            img.draggable = false;
            img.src = posterUrl;
            img.addEventListener('error', function () {
                img.remove();
            });
            imageContainer.appendChild(img);
        }

        if (rating > 0) {
            const badge = document.createElement('span');
            badge.className = 'shc-badge shc-badge-rating';
            badge.textContent = '★ ' + rating.toFixed(1);
            imageContainer.appendChild(badge);
        }

        const overlay = document.createElement('div');
        overlay.className = 'cardOverlayContainer itemAction';
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light shc-overlay-btn';
        playBtn.title = 'Apri su Jellyfin';
        playBtn.innerHTML = '<span class="material-icons cardOverlayButtonIcon">play_arrow</span>';
        overlay.appendChild(playBtn);

        scalable.appendChild(padder);
        scalable.appendChild(imageContainer);
        scalable.appendChild(overlay);

        const footer = document.createElement('div');
        footer.className = 'cardText cardTextCentered cardText-first';
        const titleLink = document.createElement('button');
        titleLink.type = 'button';
        titleLink.className = 'itemAction textActionButton shc-title-btn';
        titleLink.textContent = title;
        titleLink.title = title;
        footer.appendChild(titleLink);

        cardBox.appendChild(scalable);
        cardBox.appendChild(footer);

        const secondaryText = reasonSeed ? ('Simile a ' + reasonSeed) : year;
        if (secondaryText) {
            const secEl = document.createElement('div');
            secEl.className = 'cardText cardTextCentered cardText-secondary shc-reason-text';
            secEl.textContent = secondaryText;
            secEl.title = secondaryText;
            cardBox.appendChild(secEl);
        }

        card.appendChild(cardBox);

        card.addEventListener('click', function (e) {
            if (getDragState && getDragState()) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            openJellyfinItem(item.Id);
        });

        return card;
    }

    function buildSection(title, items, mediaType, hasTmdbKey, options) {
        if (!items || items.length === 0) {
            return null;
        }
        const opts = options || {};
        const attrValue = opts.attrValue || mediaType;

        const section = document.createElement('div');
        section.className = 'verticalSection shc-section';
        section.setAttribute(ROOT_ATTR, attrValue);

        const header = document.createElement('div');
        header.className = 'sectionTitleContainer sectionTitleContainer-cards padded-left shc-header';

        const h2 = document.createElement('h2');
        h2.className = 'sectionTitle sectionTitle-cards';
        h2.textContent = title;

        const controls = document.createElement('div');
        controls.className = 'shc-scroll-controls';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'paper-icon-button-light shc-scroll-btn';
        prevBtn.setAttribute('aria-label', 'Scorri a sinistra');
        prevBtn.title = 'Scorri a sinistra';
        prevBtn.innerHTML = '<span class="material-icons">chevron_left</span>';

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'paper-icon-button-light shc-scroll-btn';
        nextBtn.setAttribute('aria-label', 'Scorri a destra');
        nextBtn.title = 'Scorri a destra';
        nextBtn.innerHTML = '<span class="material-icons">chevron_right</span>';

        controls.appendChild(prevBtn);
        controls.appendChild(nextBtn);
        header.appendChild(h2);
        header.appendChild(controls);

        const scrollerWrap = document.createElement('div');
        scrollerWrap.className = 'shc-scroller-wrap';

        const scroller = document.createElement('div');
        scroller.pause = function () {};
        scroller.resume = function () {};
        scroller.destroy = function () {};
        scroller.className = 'itemsContainer focuscontainer-x padded-left padded-right shc-scroller';

        const getDragState = attachInteractiveScroll(scroller);

        items.forEach(function (item) {
            if (opts.isLocalLibrary) {
                scroller.appendChild(createLibraryCard(item, opts.showReason, getDragState));
            } else {
                scroller.appendChild(createCard(item, mediaType, hasTmdbKey, getDragState));
            }
        });

        prevBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            const step = Math.max(320, Math.floor(scroller.clientWidth * 0.75));
            scroller.scrollBy({ left: -step, behavior: 'smooth' });
        });

        nextBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            const step = Math.max(320, Math.floor(scroller.clientWidth * 0.75));
            scroller.scrollBy({ left: step, behavior: 'smooth' });
        });

        scrollerWrap.appendChild(scroller);
        section.appendChild(header);
        section.appendChild(scrollerWrap);
        return section;
    }

    function insertSections(container, sections, position) {
        container.querySelectorAll('[' + ROOT_ATTR + ']').forEach(function (el) {
            el.remove();
        });

        if (sections.length === 0) {
            return;
        }

        if (position === 'top') {
            for (let i = sections.length - 1; i >= 0; i--) {
                container.prepend(sections[i]);
            }
            return;
        }

        if (position === 'afterMyMedia' && container.children.length > 0) {
            const firstSection = container.children[0];
            let anchor = firstSection;
            sections.forEach(function (sec) {
                anchor.insertAdjacentElement('afterend', sec);
                anchor = sec;
            });
            return;
        }

        sections.forEach(function (sec) {
            container.appendChild(sec);
        });
    }

    function renderCarousels(forceRefresh) {
        if (!isHomeRoute() || typeof ApiClient === 'undefined') {
            return;
        }
        const container = findHomeSectionsContainer();
        if (!container) {
            return;
        }
        if (!forceRefresh && container.querySelector('[' + ROOT_ATTR + ']')) {
            return;
        }
        if (isRendering) {
            renderQueued = true;
            return;
        }

        isRendering = true;

        fetchJson('SeerrHomeCarousel/client-config').then(function (cfg) {
            const targetCount = cfg.maxItems || TARGET_DAILY_COUNT;
            const tasks = [];

            if (cfg.enableMoviesCarousel) {
                tasks.push(
                    fetchReleasedPool('movie', cfg.moviesSource, targetCount, cfg.hideAvailable)
                        .then(function (items) {
                            return buildSection(cfg.moviesTitle, items, 'movie', cfg.hasTmdbKey);
                        })
                        .catch(function () { return null; })
                );
            }
            if (cfg.enableTvCarousel) {
                tasks.push(
                    fetchReleasedPool('tv', cfg.tvSource, targetCount, cfg.hideAvailable)
                        .then(function (items) {
                            return buildSection(cfg.tvTitle, items, 'tv', cfg.hasTmdbKey);
                        })
                        .catch(function () { return null; })
                );
            }
            if (cfg.enableRecommendedMoviesCarousel !== false) {
                tasks.push(
                    fetchRecommendedLibraryItems('movie', targetCount, forceRefresh)
                        .then(function (items) {
                            return buildSection(cfg.recommendedMoviesTitle || 'Film consigliati per te', items, 'movie', cfg.hasTmdbKey, {
                                isLocalLibrary: true,
                                attrValue: 'rec-movie',
                                showReason: cfg.showRecommendationReason !== false
                            });
                        })
                        .catch(function () { return null; })
                );
            }
            if (cfg.enableRecommendedTvCarousel !== false) {
                tasks.push(
                    fetchRecommendedLibraryItems('tv', targetCount, forceRefresh)
                        .then(function (items) {
                            return buildSection(cfg.recommendedTvTitle || 'Serie TV consigliate per te', items, 'tv', cfg.hasTmdbKey, {
                                isLocalLibrary: true,
                                attrValue: 'rec-tv',
                                showReason: cfg.showRecommendationReason !== false
                            });
                        })
                        .catch(function () { return null; })
                );
            }

            return Promise.all(tasks).then(function (sections) {
                const validSections = sections.filter(Boolean);
                const latestContainer = findHomeSectionsContainer();
                if (latestContainer && isHomeRoute()) {
                    insertSections(latestContainer, validSections, cfg.homePosition);
                }
            });
        }).catch(function (err) {
            console.warn('SeerrHomeCarousel • Errore caricamento caroselli:', err);
        }).finally(function () {
            isRendering = false;
            if (renderQueued) {
                renderQueued = false;
                renderCarousels(false);
            }
        });
    }

    function init() {
        document.addEventListener('viewshow', function () {
            setTimeout(function () { renderCarousels(false); }, 150);
        });

        window.addEventListener('hashchange', function () {
            setTimeout(function () { renderCarousels(false); }, 150);
        });

        document.addEventListener('seerrfin-request-changed', function () {
            renderCarousels(true);
        });

        observer = new MutationObserver(function () {
            if (!isHomeRoute()) {
                return;
            }
            const container = findHomeSectionsContainer();
            if (container && container.children.length > 0 && !container.querySelector('[' + ROOT_ATTR + ']')) {
                renderCarousels(false);
            }
        });

        observer.observe(document.body, { childList: true, subtree: true });
        setTimeout(function () { renderCarousels(false); }, 400);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
