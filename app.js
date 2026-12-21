(() => {
    const noteStrings = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const STORAGE_RANGE = 'vpa-range';
    const STORAGE_SONGS = 'vpa-songs';
    const STORAGE_HISTORY = 'vpa-history';
    const STORAGE_NAMES = 'vpa-song-names';

    let audioContext;
    let analyser;
    let microphone;
    let scriptProcessor;
    let silentGain;
    let pitchHistory = [];
    let isAnalyzing = false;
    let currentPitch = null;
    let detectedRange = loadRange();

    let ytReady = false;
    let ytPlayer = null;
    let pendingVideoId = null;
    let currentTrack = null;
    let localAudioUrl = null;

    let sessionActive = false;
    let sessionSamples = [];
    let sessionHoldStart = 0;
    let sessionLongestHold = 0;
    let sessionNotes = new Set();
    let sessionRange = null;

    let selectedExercise = null;
    let exerciseRunning = false;
    let exerciseStepIndex = 0;
    let exerciseHoldMs = 0;
    let exerciseLastTick = 0;
    let exerciseHits = 0;
    let exerciseAttempts = 0;
    let exerciseRaf = 0;
    let toneOscillator = null;

    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const micStatus = document.getElementById('micStatus');
    const frequencyDisplay = document.getElementById('frequencyDisplay');
    const noteDisplay = document.getElementById('noteDisplay');
    const centsDisplay = document.getElementById('centsDisplay');
    const rangeDisplay = document.getElementById('rangeDisplay');
    const tunerNeedle = document.getElementById('tunerNeedle');
    const tunerStatus = document.getElementById('tunerStatus');
    const volumeBar = document.getElementById('volumeBar');
    const pitchCanvas = document.getElementById('pitchGraph');
    const pitchCtx = pitchCanvas.getContext('2d');
    const minFreqDisplay = document.getElementById('minFreq');
    const maxFreqDisplay = document.getElementById('maxFreq');
    const avgFreqDisplay = document.getElementById('avgFreq');

    const songSearch = document.getElementById('songSearch');
    const searchBtn = document.getElementById('searchBtn');
    const searchBlock = document.getElementById('searchBlock');
    const searchResults = document.getElementById('searchResults');
    const mediaError = document.getElementById('mediaError');
    const recentBlock = document.getElementById('recentBlock');
    const savedSongs = document.getElementById('savedSongs');
    const nowPlaying = document.getElementById('nowPlaying');
    const nowPlayingTitle = document.getElementById('nowPlayingTitle');
    const songNameRow = document.getElementById('songNameRow');
    const sessionState = document.getElementById('sessionState');
    const pitchState = document.getElementById('pitchState');
    const playerWrap = document.getElementById('playerWrap');
    const playerHost = document.getElementById('playerHost');
    const audioFile = document.getElementById('audioFile');
    const loadFileBtn = document.getElementById('loadFileBtn');
    const startSessionBtn = document.getElementById('startSessionBtn');
    const endSessionBtn = document.getElementById('endSessionBtn');
    const liveAccuracy = document.getElementById('liveAccuracy');
    const liveBias = document.getElementById('liveBias');
    const liveHold = document.getElementById('liveHold');
    const liveNotes = document.getElementById('liveNotes');
    const liveInRange = document.getElementById('liveInRange');
    const liveCoach = document.getElementById('liveCoach');
    const sessionReport = document.getElementById('sessionReport');
    const reportAccuracy = document.getElementById('reportAccuracy');
    const reportCents = document.getElementById('reportCents');
    const reportRange = document.getElementById('reportRange');
    const reportInRange = document.getElementById('reportInRange');
    const reportStability = document.getElementById('reportStability');
    const reportEase = document.getElementById('reportEase');
    const reportResonance = document.getElementById('reportResonance');
    const reportGrade = document.getElementById('reportGrade');
    const reportCoach = document.getElementById('reportCoach');
    const reportSaved = document.getElementById('reportSaved');
    const songNameInput = document.getElementById('songName');
    const weekSessionCount = document.getElementById('weekSessionCount');
    const weekSongCount = document.getElementById('weekSongCount');
    const weekBestGrade = document.getElementById('weekBestGrade');
    const songLog = document.getElementById('songLog');
    const sessionLog = document.getElementById('sessionLog');

    const exerciseGrid = document.getElementById('exerciseGrid');
    const exerciseStage = document.getElementById('exerciseStage');
    const exerciseTitle = document.getElementById('exerciseTitle');
    const exercisePrompt = document.getElementById('exercisePrompt');
    const exerciseTarget = document.getElementById('exerciseTarget');
    const exerciseProgress = document.getElementById('exerciseProgress');
    const exerciseStep = document.getElementById('exerciseStep');
    const exerciseMatch = document.getElementById('exerciseMatch');
    const exerciseScore = document.getElementById('exerciseScore');
    const playToneBtn = document.getElementById('playToneBtn');
    const startExerciseBtn = document.getElementById('startExerciseBtn');
    const stopExerciseBtn = document.getElementById('stopExerciseBtn');
    const exerciseCoach = document.getElementById('exerciseCoach');
    const rangeHint = document.getElementById('rangeHint');

    function setupCanvas() {
        const dpr = window.devicePixelRatio || 1;
        const rect = pitchCanvas.getBoundingClientRect();
        pitchCanvas.width = rect.width * dpr;
        pitchCanvas.height = rect.height * dpr;
        pitchCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function loadRange() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_RANGE)) || null;
        } catch {
            return null;
        }
    }

    function saveRange(range) {
        detectedRange = range;
        localStorage.setItem(STORAGE_RANGE, JSON.stringify(range));
        updateRangeHint();
    }

    function updateRangeHint() {
        if (!detectedRange) {
            rangeHint.textContent = 'Check your key and range first. Until then, drills start from a comfortable middle and grow in small steps.';
            return;
        }
        rangeHint.textContent = `Working range: ${midiToNote(detectedRange.minMidi)} to ${midiToNote(detectedRange.maxMidi)}. Tone work starts near ${midiToNote(detectedRange.avgMidi)}; higher notes come after the sound is easy and ringing.`;
    }

    function midiToFreq(midi) {
        return 440 * Math.pow(2, (midi - 69) / 12);
    }

    function midiToNote(midi) {
        const rounded = Math.round(midi);
        const octave = Math.floor(rounded / 12) - 1;
        return noteStrings[(rounded % 12 + 12) % 12] + octave;
    }

    function autoCorrelate(buffer, sampleRate) {
        const SIZE = buffer.length;
        const MAX_SAMPLES = Math.floor(SIZE / 2);
        let bestOffset = -1;
        let bestCorrelation = 0;
        let rms = 0;

        for (let i = 0; i < SIZE; i++) {
            const val = buffer[i];
            rms += val * val;
        }
        rms = Math.sqrt(rms / SIZE);
        if (rms < 0.01) return -1;

        let lastCorrelation = 1;
        for (let offset = 1; offset < MAX_SAMPLES; offset++) {
            let correlation = 0;
            for (let i = 0; i < MAX_SAMPLES; i++) {
                correlation += Math.abs(buffer[i] - buffer[i + offset]);
            }
            correlation = 1 - (correlation / MAX_SAMPLES);
            if (correlation > 0.9 && correlation > lastCorrelation && correlation > bestCorrelation) {
                bestCorrelation = correlation;
                bestOffset = offset;
            }
            lastCorrelation = correlation;
        }

        if (bestCorrelation > 0.01) {
            return sampleRate / bestOffset;
        }
        return -1;
    }

    function frequencyToNote(frequency) {
        const noteNum = 12 * (Math.log(frequency / 440) / Math.log(2));
        const rounded = Math.round(noteNum);
        const midi = rounded + 69;
        const cents = Math.round((noteNum - rounded) * 100);
        const octave = Math.floor(midi / 12) - 1;
        const note = noteStrings[(midi % 12 + 12) % 12];
        return { note: note + octave, cents, frequency, midi };
    }

    function getVocalRange(frequency) {
        if (frequency >= 262 && frequency <= 1047) {
            if (frequency >= 349) return 'Upper voice';
            return 'Middle voice';
        }
        if (frequency >= 175 && frequency <= 698) {
            if (frequency < 262) return 'Lower middle';
            if (frequency < 349) return 'Middle voice';
        }
        if (frequency >= 130 && frequency <= 523) {
            if (frequency < 175) return 'Low voice';
            if (frequency < 262) return 'Low / middle';
        }
        if (frequency >= 82 && frequency <= 330) {
            if (frequency < 130) return 'Low voice';
            if (frequency < 175) return 'Low voice';
        }
        if (frequency < 82) return 'Very low';
        if (frequency > 1047) return 'High extension';
        return '--';
    }

    function updateTuner(cents) {
        const clampedCents = Math.max(-50, Math.min(50, cents));
        tunerNeedle.style.left = (50 + (clampedCents / 50) * 50) + '%';
        if (Math.abs(cents) <= 8) {
            tunerStatus.textContent = 'IN TUNE';
            tunerStatus.className = 'tuner-status in-tune';
        } else if (cents > 8) {
            tunerStatus.textContent = 'SHARP';
            tunerStatus.className = 'tuner-status sharp';
        } else {
            tunerStatus.textContent = 'FLAT';
            tunerStatus.className = 'tuner-status flat';
        }
    }

    function drawPitchGraph() {
        const rect = pitchCanvas.getBoundingClientRect();
        const width = rect.width;
        const height = rect.height;
        pitchCtx.clearRect(0, 0, width, height);
        if (pitchHistory.length < 2) return;

        const frequencies = pitchHistory.map((p) => p.frequency);
        const minFreq = Math.min(...frequencies);
        const maxFreq = Math.max(...frequencies);
        const range = maxFreq - minFreq || 100;

        pitchCtx.strokeStyle = 'rgba(160, 174, 192, 0.1)';
        pitchCtx.lineWidth = 1;
        for (let i = 0; i <= 4; i++) {
            const y = (height / 4) * i;
            pitchCtx.beginPath();
            pitchCtx.moveTo(0, y);
            pitchCtx.lineTo(width, y);
            pitchCtx.stroke();
        }

        const gradient = pitchCtx.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, 'rgba(0, 255, 136, 0.6)');
        gradient.addColorStop(0.5, 'rgba(0, 212, 255, 0.6)');
        gradient.addColorStop(1, 'rgba(255, 0, 128, 0.6)');

        pitchCtx.beginPath();
        const maxPoints = Math.min(pitchHistory.length, 100);
        const startIndex = pitchHistory.length - maxPoints;
        for (let i = 0; i < maxPoints; i++) {
            const point = pitchHistory[startIndex + i];
            const x = (i / (maxPoints - 1)) * width;
            const y = height - ((point.frequency - minFreq) / range) * (height - 40) - 20;
            if (i === 0) pitchCtx.moveTo(x, y);
            else pitchCtx.lineTo(x, y);
        }
        pitchCtx.strokeStyle = gradient;
        pitchCtx.lineWidth = 3;
        pitchCtx.lineCap = 'round';
        pitchCtx.lineJoin = 'round';
        pitchCtx.stroke();
        pitchCtx.shadowBlur = 15;
        pitchCtx.shadowColor = 'rgba(0, 255, 136, 0.5)';
        pitchCtx.stroke();
        pitchCtx.shadowBlur = 0;
    }

    function updateStats() {
        if (pitchHistory.length === 0) return;
        const frequencies = pitchHistory.map((p) => p.frequency);
        const min = Math.min(...frequencies);
        const max = Math.max(...frequencies);
        const avg = frequencies.reduce((a, b) => a + b, 0) / frequencies.length;
        const minNote = frequencyToNote(min);
        const maxNote = frequencyToNote(max);
        const avgNote = frequencyToNote(avg);
        minFreqDisplay.textContent = minNote.note;
        maxFreqDisplay.textContent = maxNote.note;
        avgFreqDisplay.textContent = avgNote.note;

        const nextRange = {
            minMidi: Math.min(detectedRange?.minMidi ?? minNote.midi, minNote.midi),
            maxMidi: Math.max(detectedRange?.maxMidi ?? maxNote.midi, maxNote.midi),
            avgMidi: avgNote.midi
        };
        if (!detectedRange || nextRange.minMidi !== detectedRange.minMidi || nextRange.maxMidi !== detectedRange.maxMidi) {
            saveRange(nextRange);
        } else {
            detectedRange.avgMidi = avgNote.midi;
        }
    }

    function bufferRms(buffer) {
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
        return Math.sqrt(sum / buffer.length);
    }

    function updateVolume(buffer) {
        volumeBar.style.width = Math.min(100, bufferRms(buffer) * 500) + '%';
    }

    function measureResonance() {
        if (!analyser || !audioContext) return 0;
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        const nyquist = audioContext.sampleRate / 2;
        let ring = 0;
        let total = 0;
        for (let i = 1; i < data.length; i++) {
            const freq = (i / data.length) * nyquist;
            const mag = data[i];
            total += mag;
            if (freq >= 1200 && freq <= 3500) ring += mag;
        }
        if (!total) return 0;
        return Math.max(0, Math.min(100, Math.round((ring / total) * 220)));
    }

    function centsOffTarget(frequency, targetMidi) {
        const midi = 69 + 12 * (Math.log(frequency / 440) / Math.log(2));
        return (midi - targetMidi) * 100;
    }

    function updatePitch(buffer) {
        const frequency = autoCorrelate(buffer, audioContext.sampleRate);
        if (!(frequency > 70 && frequency < 1400)) {
            currentPitch = null;
            return;
        }

        const noteInfo = frequencyToNote(frequency);
        currentPitch = noteInfo;
        frequencyDisplay.textContent = Math.round(frequency);
        noteDisplay.textContent = noteInfo.note;
        centsDisplay.textContent = (noteInfo.cents > 0 ? '+' : '') + noteInfo.cents;
        rangeDisplay.textContent = getVocalRange(frequency);
        updateTuner(noteInfo.cents);

        pitchHistory.push({ frequency, timestamp: Date.now() });
        if (pitchHistory.length > 100) pitchHistory.shift();
        drawPitchGraph();
        updateStats();

        if (sessionActive) recordSessionSample(noteInfo, buffer);
        if (exerciseRunning) updateExerciseMatch(noteInfo);
    }

    async function startAnalysis() {
        if (isAnalyzing) return true;
        try {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
            if (audioContext.state === 'suspended') await audioContext.resume();
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: false
                }
            });

            microphone = audioContext.createMediaStreamSource(stream);
            analyser = audioContext.createAnalyser();
            analyser.fftSize = 4096;
            scriptProcessor = audioContext.createScriptProcessor(4096, 1, 1);
            silentGain = audioContext.createGain();
            silentGain.gain.value = 0;

            microphone.connect(analyser);
            analyser.connect(scriptProcessor);
            scriptProcessor.connect(silentGain);
            silentGain.connect(audioContext.destination);

            scriptProcessor.onaudioprocess = (event) => {
                if (!isAnalyzing) return;
                const buffer = event.inputBuffer.getChannelData(0);
                updatePitch(buffer);
                updateVolume(buffer);
            };

            isAnalyzing = true;
            startBtn.disabled = true;
            stopBtn.disabled = false;
            micStatus.textContent = 'Mic on';
            micStatus.classList.add('live');
            pitchState.textContent = 'Live pitch';
            tunerStatus.textContent = 'Listening';
            tunerStatus.className = 'tuner-status';
            return true;
        } catch (error) {
            console.error('Error accessing microphone:', error);
            showError('Unable to access microphone. Please check permissions.');
            return false;
        }
    }

    function stopAnalysis() {
        isAnalyzing = false;
        currentPitch = null;
        if (sessionActive) endSession();
        if (exerciseRunning) stopExercise();

        if (scriptProcessor) {
            scriptProcessor.disconnect();
            scriptProcessor = null;
        }
        if (analyser) {
            analyser.disconnect();
            analyser = null;
        }
        if (silentGain) {
            silentGain.disconnect();
            silentGain = null;
        }
        if (microphone) {
            microphone.disconnect();
            microphone.mediaStream.getTracks().forEach((track) => track.stop());
            microphone = null;
        }
        if (audioContext) {
            audioContext.close();
            audioContext = null;
        }

        startBtn.disabled = false;
        stopBtn.disabled = true;
        micStatus.textContent = 'Mic off';
        micStatus.classList.remove('live');
        pitchState.textContent = 'Mic off';
        tunerStatus.textContent = 'Mic off';
        tunerStatus.className = 'tuner-status';
        volumeBar.style.width = '0%';
    }

    function showError(message) {
        const existing = document.querySelector('.error-message.mic-error');
        if (existing) existing.remove();
        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-message mic-error';
        errorDiv.textContent = message;
        document.querySelector('.container').insertBefore(errorDiv, document.querySelector('.studio-bar').nextSibling);
    }

    function parseYouTubeId(value) {
        const raw = (value || '').trim();
        if (!raw) return null;
        try {
            const url = new URL(raw);
            if (url.hostname.includes('youtu.be')) {
                return url.pathname.split('/').filter(Boolean)[0] || null;
            }
            if (url.hostname.includes('youtube.com') || url.hostname.includes('youtube-nocookie.com')) {
                if (url.searchParams.get('v')) return url.searchParams.get('v');
                const parts = url.pathname.split('/').filter(Boolean);
                const marker = parts.findIndex((part) => part === 'embed' || part === 'shorts' || part === 'live');
                if (marker >= 0) return parts[marker + 1] || null;
            }
        } catch {
            return null;
        }
        return null;
    }

    function loadSongs() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_SONGS)) || [];
        } catch {
            return [];
        }
    }

    function saveSong(track) {
        if (track.platform === 'file') return;
        const songs = loadSongs().filter((song) => !(song.platform === track.platform && song.id === track.id));
        songs.unshift(track);
        localStorage.setItem(STORAGE_SONGS, JSON.stringify(songs.slice(0, 8)));
        renderSongs();
    }

    function looksLikeTrackId(value, song) {
        const text = String(value || '').trim();
        if (!text) return true;
        if (song?.id && text === song.id) return true;
        if (/^(YouTube|Spotify|SoundCloud|Apple Music|Vimeo|Track)\s*[·.]?\s*/i.test(text) && text.includes(song?.id || '___')) return true;
        if (/^[\w-]{11}$/.test(text)) return true;
        return false;
    }

    function songLabel(song) {
        const saved = loadSongNames()[songKey(song)];
        if (saved && !looksLikeTrackId(saved, song)) return saved;
        if (song.name && !looksLikeTrackId(song.name, song)) return song.name;
        if (song.title && !looksLikeTrackId(song.title, song)) return song.title;
        return 'Saved song';
    }

    function renderSongs() {
        const seen = new Set();
        const songs = loadSongs().filter((song) => {
            if (song.platform && song.platform !== 'youtube') return false;
            if (!song.id || seen.has(song.id)) return false;
            seen.add(song.id);
            return true;
        });
        savedSongs.innerHTML = '';
        recentBlock.classList.toggle('hidden', songs.length === 0);
        songs.forEach((song) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'song-chip';
            chip.textContent = songLabel(song);
            chip.addEventListener('click', () => {
                const label = songLabel(song);
                songNameInput.value = label === 'Saved song' ? '' : label;
                loadYouTubeVideo(song.id, label === 'Saved song' ? '' : label);
            });
            savedSongs.appendChild(chip);
            if (songLabel(song) === 'Saved song' && song.id) {
                fetchYouTubeTitle(song.id).then((title) => {
                    if (!title) return;
                    song.title = title;
                    song.name = title;
                    const stored = loadSongs().map((item) => item.id === song.id && (!item.platform || item.platform === 'youtube')
                        ? { ...item, title, name: title, platform: 'youtube' }
                        : item);
                    localStorage.setItem(STORAGE_SONGS, JSON.stringify(stored));
                    chip.textContent = title;
                });
            }
        });
    }

    function setMediaError(message) {
        if (!message) {
            mediaError.classList.add('hidden');
            mediaError.textContent = '';
            return;
        }
        mediaError.textContent = message;
        mediaError.classList.remove('hidden');
    }

    function resetPlayerHost() {
        if (ytPlayer && ytPlayer.destroy) {
            try { ytPlayer.destroy(); } catch {}
        }
        ytPlayer = null;
        if (localAudioUrl) {
            URL.revokeObjectURL(localAudioUrl);
            localAudioUrl = null;
        }
        playerHost.innerHTML = '';
        playerWrap.classList.remove('audio', 'tall');
    }

    function createYouTubePlayer(videoId) {
        resetPlayerHost();
        playerWrap.classList.remove('hidden');
        const mount = document.createElement('div');
        mount.id = 'youtubePlayer';
        playerHost.appendChild(mount);
        ytPlayer = new YT.Player('youtubePlayer', {
            videoId,
            playerVars: {
                rel: 0,
                modestbranding: 1,
                playsinline: 1
            },
            events: {
                onError: () => {
                    setMediaError('This video cannot play here. Choose another search result.');
                }
            }
        });
    }

    async function fetchYouTubeTitle(videoId) {
        try {
            const response = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`);
            if (!response.ok) return '';
            const data = await response.json();
            return data.title || '';
        } catch {
            return '';
        }
    }

    function loadYouTubeVideo(videoId, title) {
        if (!videoId) {
            setMediaError('Choose a song from the search results.');
            return false;
        }
        setMediaError('');
        const cleanTitle = (title || '').trim();
        currentTrack = {
            platform: 'youtube',
            id: videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            title: cleanTitle || 'YouTube song'
        };
        if (ytReady && window.YT && window.YT.Player) {
            createYouTubePlayer(videoId);
        } else {
            pendingVideoId = videoId;
            playerWrap.classList.remove('hidden');
        }
        const savedName = loadSongNames()[songKey(currentTrack)] || '';
        songNameInput.value = savedName || cleanTitle || songNameInput.value;
        applySongName();
        saveSong(currentTrack);
        nowPlaying.classList.remove('hidden');
        nowPlayingTitle.textContent = songNameInput.value || cleanTitle || 'Song loaded';
        songNameRow.classList.remove('hidden');
        liveCoach.textContent = 'Song loaded. Start the mic, press play, and sing along. Headphones keep the pitch reading focused on your voice.';
        if (!cleanTitle) {
            fetchYouTubeTitle(videoId).then((fetched) => {
                if (!fetched || !currentTrack || currentTrack.id !== videoId) return;
                currentTrack.title = fetched;
                if (!(songNameInput.value || '').trim() || songNameInput.value === 'YouTube song') {
                    songNameInput.value = fetched;
                }
                applySongName();
                saveSong(currentTrack);
                nowPlayingTitle.textContent = songNameInput.value || fetched;
            });
        }
        return true;
    }

    function videoIdFromPipedUrl(url) {
        const match = String(url || '').match(/[?&]v=([\w-]{11})/);
        return match ? match[1] : null;
    }

    async function searchYouTube(query) {
        const sources = [
            {
                url: `https://api.piped.private.coffee/search?q=${encodeURIComponent(query)}&filter=videos`,
                parse: (data) => (data.items || [])
                    .filter((item) => item.type === 'stream')
                    .map((item) => ({
                        id: videoIdFromPipedUrl(item.url),
                        title: item.title,
                        author: item.uploaderName || item.uploader || '',
                        thumbnail: item.thumbnail || ''
                    }))
            },
            {
                url: `https://yt.chocolatemoo53.com/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
                parse: (data) => (Array.isArray(data) ? data : [])
                    .filter((item) => item.type === 'video')
                    .map((item) => ({
                        id: item.videoId,
                        title: item.title,
                        author: item.author || '',
                        thumbnail: item.videoThumbnails?.[3]?.url || item.videoThumbnails?.[0]?.url || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`
                    }))
            }
        ];

        for (const source of sources) {
            try {
                const response = await fetch(source.url);
                if (!response.ok) continue;
                const results = source.parse(await response.json()).filter((item) => item.id && item.title).slice(0, 8);
                if (results.length) return results;
            } catch {
                continue;
            }
        }
        return [];
    }

    function renderSearchResults(results) {
        searchResults.innerHTML = '';
        results.forEach((result) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'search-result';
            const image = document.createElement('img');
            image.src = result.thumbnail || `https://i.ytimg.com/vi/${result.id}/hqdefault.jpg`;
            image.alt = '';
            const text = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = result.title;
            const author = document.createElement('span');
            author.textContent = result.author || 'YouTube';
            text.appendChild(title);
            text.appendChild(author);
            button.appendChild(image);
            button.appendChild(text);
            button.addEventListener('click', () => {
                songNameInput.value = result.title;
                loadYouTubeVideo(result.id, result.title);
            });
            searchResults.appendChild(button);
        });
    }

    async function runSongSearch() {
        const query = (songSearch.value || '').trim();
        if (!query) {
            setMediaError('Type a song name to search YouTube.');
            return;
        }
        const pastedId = parseYouTubeId(query);
        if (pastedId) {
            searchResults.innerHTML = '';
            loadYouTubeVideo(pastedId, '');
            return;
        }
        setMediaError('');
        searchBtn.disabled = true;
        searchBlock.classList.remove('hidden');
        searchResults.innerHTML = '<div class="log-empty">Searching…</div>';
        const results = await searchYouTube(query);
        searchBtn.disabled = false;
        if (!results.length) {
            searchResults.innerHTML = '';
            searchBlock.classList.add('hidden');
            setMediaError('No songs found. Try a different song name.');
            return;
        }
        renderSearchResults(results);
    }

    function loadLocalFile() {
        const file = audioFile.files && audioFile.files[0];
        if (!file) {
            setMediaError('Choose an audio file to sing along with.');
            return;
        }
        setMediaError('');
        resetPlayerHost();
        localAudioUrl = URL.createObjectURL(file);
        const audio = document.createElement('audio');
        audio.id = 'localAudio';
        audio.controls = true;
        audio.src = localAudioUrl;
        playerHost.appendChild(audio);
        playerWrap.classList.remove('hidden');
        playerWrap.classList.add('audio');
        currentTrack = {
            platform: 'file',
            id: file.name,
            url: file.name,
            title: file.name
        };
        songNameInput.value = loadSongNames()[songKey(currentTrack)] || file.name.replace(/\.[^.]+$/, '');
        applySongName();
        nowPlaying.classList.remove('hidden');
        nowPlayingTitle.textContent = songNameInput.value;
        songNameRow.classList.remove('hidden');
        liveCoach.textContent = 'File loaded. Start the mic, press play, and sing with the track. Headphones keep the pitch reading focused on your voice.';
    }

    function songKey(track) {
        return `${track.platform || 'youtube'}:${track.id}`;
    }

    function loadSongNames() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_NAMES)) || {};
        } catch {
            return {};
        }
    }

    function saveSongName(track, name) {
        if (!track || !name) return;
        const names = loadSongNames();
        names[songKey(track)] = name;
        localStorage.setItem(STORAGE_NAMES, JSON.stringify(names));
    }

    function resolveSongName(track) {
        const typed = (songNameInput.value || '').trim();
        if (typed) return typed;
        const saved = loadSongNames()[songKey(track)];
        if (saved) return saved;
        if (track.title && track.title !== track.id) return track.title;
        return 'Saved song';
    }

    function applySongName() {
        if (!currentTrack) return;
        const name = resolveSongName(currentTrack);
        currentTrack.name = name;
        if ((songNameInput.value || '').trim()) saveSongName(currentTrack, name);
        else if (!songNameInput.value) songNameInput.value = loadSongNames()[songKey(currentTrack)] || '';
    }

    function loadHistory() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_HISTORY)) || [];
        } catch {
            return [];
        }
    }

    function saveHistory(history) {
        localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history.slice(0, 200)));
    }

    function startOfWeek(date = new Date()) {
        const start = new Date(date);
        const day = start.getDay();
        const diff = day === 0 ? 6 : day - 1;
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - diff);
        return start;
    }

    function gradeFromSummary(summary) {
        const parts = [
            [summary.accuracy, 0.3],
            [summary.stability, 0.2],
            [summary.ease, 0.15],
            [summary.resonance, 0.15]
        ];
        if (summary.inRange != null) parts.push([summary.inRange, 0.2]);
        const weight = parts.reduce((sum, part) => sum + part[1], 0);
        const score = Math.round(parts.reduce((sum, part) => sum + part[0] * part[1], 0) / weight);
        let letter = 'F';
        if (score >= 90) letter = 'A';
        else if (score >= 80) letter = 'B';
        else if (score >= 70) letter = 'C';
        else if (score >= 60) letter = 'D';
        return { score, letter };
    }

    function recordSession(summary) {
        if (!currentTrack || !sessionSamples.length) return null;
        applySongName();
        const grade = gradeFromSummary(summary);
        const entry = {
            id: `${Date.now()}`,
            songKey: songKey(currentTrack),
            songName: currentTrack.name || resolveSongName(currentTrack),
            platform: currentTrack.platform,
            url: currentTrack.url,
            sungAt: new Date().toISOString(),
            accuracy: summary.accuracy,
            stability: summary.stability,
            ease: summary.ease,
            resonance: summary.resonance,
            inRange: summary.inRange,
            avgAbsCents: summary.avgAbsCents,
            range: summary.minNote === '--' ? '--' : `${summary.minNote}–${summary.maxNote}`,
            score: grade.score,
            grade: grade.letter
        };
        const history = loadHistory();
        history.unshift(entry);
        saveHistory(history);
        renderPracticeLog();
        return entry;
    }

    function weeklyHistory(history = loadHistory()) {
        const weekStart = startOfWeek().getTime();
        return history.filter((entry) => new Date(entry.sungAt).getTime() >= weekStart);
    }

    function renderPracticeLog() {
        const history = loadHistory();
        const week = weeklyHistory(history);
        const songsThisWeek = new Set(week.map((entry) => entry.songKey));
        weekSessionCount.textContent = String(week.length);
        weekSongCount.textContent = String(songsThisWeek.size);
        weekBestGrade.textContent = week.length
            ? week.slice().sort((a, b) => b.score - a.score)[0].grade
            : '--';

        const grouped = {};
        history.forEach((entry) => {
            if (!grouped[entry.songKey]) {
                grouped[entry.songKey] = {
                    songKey: entry.songKey,
                    songName: entry.songName,
                    platform: entry.platform,
                    url: entry.url,
                    total: 0,
                    weekCount: 0,
                    latest: entry,
                    best: entry
                };
            }
            const song = grouped[entry.songKey];
            song.total += 1;
            song.songName = entry.songName || song.songName;
            if (new Date(entry.sungAt) >= startOfWeek()) song.weekCount += 1;
            if (entry.score > song.best.score) song.best = entry;
        });

        const songs = Object.values(grouped).sort((a, b) => b.weekCount - a.weekCount || b.total - a.total);
        songLog.innerHTML = '';
        if (!songs.length) {
            songLog.innerHTML = '<div class="log-empty">No songs saved yet. Finish a singing session to start the log.</div>';
        } else {
            songs.forEach((song) => {
                const item = document.createElement('div');
                item.className = 'log-item';
                item.innerHTML = `
                    <div>
                        <div class="log-title">${song.songName}</div>
                        <div class="log-meta">Last sung ${new Date(song.latest.sungAt).toLocaleDateString()}</div>
                    </div>
                    <div class="log-stat"><strong>${song.weekCount}</strong><span>This week</span></div>
                    <div class="log-stat"><strong>${song.total}</strong><span>All time</span></div>
                    <div class="log-grade">${song.latest.grade}</div>
                `;
                if (song.platform !== 'file') {
                    const again = document.createElement('button');
                    again.type = 'button';
                    again.className = 'song-chip';
                    again.textContent = 'Sing again';
                    again.addEventListener('click', () => {
                        setMode('sing');
                        songNameInput.value = song.songName;
                        const videoId = parseYouTubeId(song.url) || (song.platform === 'youtube' ? song.songKey.split(':')[1] : '');
                        if (videoId) {
                            loadYouTubeVideo(videoId, song.songName);
                        } else {
                            songSearch.value = song.songName;
                            runSongSearch();
                        }
                    });
                    item.appendChild(again);
                }
                songLog.appendChild(item);
            });
        }

        sessionLog.innerHTML = '';
        if (!history.length) {
            sessionLog.innerHTML = '<div class="log-empty">No sessions yet.</div>';
        } else {
            history.slice(0, 12).forEach((entry) => {
                const item = document.createElement('div');
                item.className = 'log-item';
                item.innerHTML = `
                    <div>
                        <div class="log-title">${entry.songName}</div>
                        <div class="log-meta">${new Date(entry.sungAt).toLocaleString()} · ${entry.accuracy}% in tune · ${entry.inRange == null ? '--' : entry.inRange + '%'} in range · ease ${entry.ease ?? '--'} · resonance ${entry.resonance ?? '--'} · even tone ${entry.stability ?? '--'}</div>
                    </div>
                    <div class="log-stat"><strong>${entry.score}</strong><span>Score</span></div>
                    <div class="log-stat"><strong>${entry.avgAbsCents}</strong><span>Cents off</span></div>
                    <div class="log-grade">${entry.grade}</div>
                `;
                sessionLog.appendChild(item);
            });
        }
    }

    window.onYouTubeIframeAPIReady = function onYouTubeIframeAPIReady() {
        ytReady = true;
        if (pendingVideoId) {
            createYouTubePlayer(pendingVideoId);
            pendingVideoId = null;
        }
    };

    function resetLiveSessionUi() {
        liveAccuracy.textContent = '--';
        liveBias.textContent = '--';
        liveHold.textContent = '--';
        liveNotes.textContent = '--';
        liveInRange.textContent = '--';
    }

    function recordSessionSample(noteInfo, buffer) {
        const now = Date.now();
        sessionSamples.push({
            frequency: noteInfo.frequency,
            cents: noteInfo.cents,
            midi: noteInfo.midi,
            note: noteInfo.note,
            volume: buffer ? bufferRms(buffer) : 0,
            resonance: measureResonance(),
            t: now
        });
        sessionNotes.add(noteInfo.note);

        if (Math.abs(noteInfo.cents) <= 15) {
            if (!sessionHoldStart) sessionHoldStart = now;
            sessionLongestHold = Math.max(sessionLongestHold, now - sessionHoldStart);
        } else {
            sessionHoldStart = 0;
        }
        renderLiveFeedback();
    }

    function summarizeSamples(samples) {
        if (!samples.length) {
            return {
                accuracy: 0,
                avgAbsCents: 0,
                bias: 0,
                minNote: '--',
                maxNote: '--',
                stability: 0,
                ease: 0,
                resonance: 0,
                inRange: sessionRange ? 0 : null
            };
        }
        const inTune = samples.filter((sample) => Math.abs(sample.cents) <= 15).length;
        const avgAbsCents = samples.reduce((sum, sample) => sum + Math.abs(sample.cents), 0) / samples.length;
        const bias = samples.reduce((sum, sample) => sum + sample.cents, 0) / samples.length;
        const midis = samples.map((sample) => sample.midi);
        const minMidi = Math.min(...midis);
        const maxMidi = Math.max(...midis);
        const mean = midis.reduce((sum, midi) => sum + midi, 0) / midis.length;
        const variance = midis.reduce((sum, midi) => sum + (midi - mean) ** 2, 0) / midis.length;
        const volumes = samples.map((sample) => sample.volume || 0);
        const avgVolume = volumes.reduce((sum, volume) => sum + volume, 0) / volumes.length;
        const volumeVariance = volumes.reduce((sum, volume) => sum + (volume - avgVolume) ** 2, 0) / volumes.length;
        let ease = 100;
        if (avgVolume < 0.02) ease -= 28;
        if (avgVolume > 0.16) ease -= 32;
        ease -= Math.min(35, Math.sqrt(volumeVariance) * 380);
        if (bias >= 10) ease -= 12;
        const resonance = Math.round(samples.reduce((sum, sample) => sum + (sample.resonance || 0), 0) / samples.length);
        const inRange = sessionRange
            ? Math.round((samples.filter((sample) => sample.midi >= sessionRange.minMidi && sample.midi <= sessionRange.maxMidi).length / samples.length) * 100)
            : null;
        return {
            accuracy: Math.round((inTune / samples.length) * 100),
            avgAbsCents: Math.round(avgAbsCents),
            bias,
            minNote: midiToNote(minMidi),
            maxNote: midiToNote(maxMidi),
            minMidi,
            maxMidi,
            stability: Math.max(0, Math.round(100 - Math.sqrt(variance) * 18)),
            ease: Math.max(0, Math.min(100, Math.round(ease))),
            resonance,
            inRange
        };
    }

    function coachFromSummary(summary, longestHoldMs) {
        const notes = [];
        if (summary.stability >= 75 && longestHoldMs >= 2500) {
            notes.push('The tone is staying even. That steadiness is a strong start.');
        } else {
            notes.push('Keep the jaw loose, the onset easy, and the color the same from note to note.');
        }

        if (summary.accuracy >= 75) {
            notes.push('Pitch is locking in. Keep the same free onset and let the tone stay ringing.');
        } else if (summary.accuracy >= 50) {
            notes.push('You are finding the pitch center often. Slow the phrase down and land each note with an unforced sound.');
        } else {
            notes.push('The line is drifting. Hum the melody first, then open to a pure vowel once the pitch and tone both feel easy.');
        }

        if (summary.bias <= -8) {
            notes.push('You are sitting under the pitch. Lift the resonance a little, without adding volume.');
        } else if (summary.bias >= 8) {
            notes.push('You are pressing above the pitch. Ease the breath and let the note settle into a rounder sound.');
        } else {
            notes.push('Sharp and flat errors are balanced, which gives the line a calm, classical shape.');
        }

        if (summary.inRange != null && summary.inRange < 80) {
            notes.push(`${summary.inRange}% of the notes stayed inside your checked range. Come back to the notes that already feel easy before stretching farther.`);
        } else if (summary.inRange != null) {
            notes.push(`${summary.inRange}% of the notes stayed inside your checked range.`);
        }

        if (detectedRange && summary.maxMidi >= detectedRange.maxMidi) {
            notes.push(`You touched ${summary.maxNote}, at the top of your tracked range. Keep that high note light and forward.`);
        } else if (summary.maxNote !== '--') {
            notes.push(`Highest note this session: ${summary.maxNote}. Repeat the phrase and keep the same color if you step higher.`);
        }

        if (longestHoldMs >= 2500) {
            notes.push('Your even hold is useful for legato and classical phrasing.');
        } else {
            notes.push('Hold one pitch for three seconds with the same tone before adding more motion.');
        }
        return notes.join(' ');
    }

    function renderLiveFeedback() {
        const summary = summarizeSamples(sessionSamples);
        liveAccuracy.textContent = summary.accuracy + '%';
        liveBias.textContent = summary.bias > 4 ? 'Sharp' : summary.bias < -4 ? 'Flat' : 'Centered';
        liveHold.textContent = (sessionLongestHold / 1000).toFixed(1) + 's';
        liveNotes.textContent = String(sessionNotes.size);
        liveInRange.textContent = summary.inRange == null ? '--' : summary.inRange + '%';
        liveCoach.textContent = coachFromSummary(summary, sessionLongestHold);
    }

    async function startSession() {
        const micReady = await startAnalysis();
        if (!micReady) return;
        if (!currentTrack) {
            setMediaError('Load a track before starting a singing session.');
            return;
        }
        sessionActive = true;
        sessionSamples = [];
        sessionHoldStart = 0;
        sessionLongestHold = 0;
        sessionNotes = new Set();
        sessionRange = detectedRange
            ? { minMidi: detectedRange.minMidi, maxMidi: detectedRange.maxMidi }
            : null;
        sessionReport.classList.add('hidden');
        reportSaved.classList.add('hidden');
        startSessionBtn.disabled = true;
        endSessionBtn.disabled = false;
        resetLiveSessionUi();
        sessionState.textContent = 'Session live';
        liveCoach.textContent = 'Session running. Sing with the track. Keep the tone easy, then watch the tuner. Stay light on the higher notes.';
        if (currentTrack.platform === 'youtube' && ytPlayer && ytPlayer.playVideo) ytPlayer.playVideo();
        const localAudio = document.getElementById('localAudio');
        if (currentTrack.platform === 'file' && localAudio) localAudio.play();
    }

    function endSession() {
        if (!sessionActive) return;
        sessionActive = false;
        sessionState.textContent = 'Session ended';
        startSessionBtn.disabled = false;
        endSessionBtn.disabled = true;
        const summary = summarizeSamples(sessionSamples);
        reportAccuracy.textContent = summary.accuracy + '%';
        reportCents.textContent = String(summary.avgAbsCents);
        reportRange.textContent = summary.minNote === '--' ? '--' : `${summary.minNote}–${summary.maxNote}`;
        reportInRange.textContent = summary.inRange == null ? '--' : summary.inRange + '%';
        reportStability.textContent = summary.stability + '%';
        reportEase.textContent = summary.ease + '%';
        reportResonance.textContent = summary.resonance + '%';
        reportGrade.textContent = sessionSamples.length ? gradeFromSummary(summary).letter : '--';
        reportCoach.textContent = sessionSamples.length
            ? coachFromSummary(summary, sessionLongestHold)
            : 'No pitched singing was captured. Check the mic, use headphones, and try the song again.';
        const saved = recordSession(summary);
        if (saved) {
            const weekCount = weeklyHistory().filter((entry) => entry.songKey === saved.songKey).length;
            reportSaved.textContent = `Saved to your practice log: ${saved.songName} · grade ${saved.grade} · ${weekCount} time${weekCount === 1 ? '' : 's'} this week.`;
            reportSaved.classList.remove('hidden');
        } else {
            reportSaved.classList.add('hidden');
        }
        sessionReport.classList.remove('hidden');
        liveCoach.textContent = 'Session ended. Review the report, then sing the song again with an easier, more even tone.';
    }

    function trainingAnchors() {
        const avg = detectedRange?.avgMidi ?? 55;
        const max = detectedRange?.maxMidi ?? 60;
        const min = detectedRange?.minMidi ?? 48;
        const mid = Math.round(avg);
        const low = Math.max(min, mid - 5);
        const highStart = Math.min(max, mid + 3);
        const climb1 = Math.min(max + 1, highStart + 1);
        const climb2 = Math.min(max + 2, highStart + 2);
        const climb3 = Math.min(max + 3, highStart + 3);
        return { min, max, mid, low, highStart, climb1, climb2, climb3 };
    }

    function buildExercises() {
        const a = trainingAnchors();
        return [
            {
                id: 'hum',
                title: 'Easy onset hum',
                blurb: 'Start here: a quiet, free hum with no push.',
                steps: [
                    { prompt: 'Hum gently on this middle pitch. Keep the jaw loose and the sound easy, not loud.', midi: a.mid, hold: 4000, tone: true },
                    { prompt: 'Stay on the hum and keep the same easy, even color.', midi: a.mid, hold: 4000, tone: true }
                ]
            },
            {
                id: 'resonance',
                title: 'Ringing resonance',
                blurb: 'Bring the tone into the mask so the voice sounds clear and ringing.',
                steps: [
                    { prompt: 'Sing "ng" as in "sing," feeling buzz behind the nose.', midi: a.mid, hold: 4000, tone: true },
                    { prompt: 'Open from "ng" to "ah" without dropping the pitch or the ring.', midi: a.mid, hold: 4000, tone: true },
                    { prompt: 'Repeat "ng" to "ee." Keep it bright, not loud.', midi: a.highStart, hold: 4000, tone: true }
                ]
            },
            {
                id: 'vowels',
                title: 'Pure vowels',
                blurb: 'Keep one color while the vowel changes.',
                steps: ['ah', 'eh', 'ee', 'oh', 'oo'].map((vowel) => ({
                    prompt: `Stay on the pitch and sing "${vowel}" with a tall, open, even shape.`,
                    midi: a.mid,
                    hold: 2500,
                    tone: true
                }))
            },
            {
                id: 'messa',
                title: 'Messa di voce',
                blurb: 'Swell and fade on one pitch so the tone stays even at every volume.',
                steps: [
                    { prompt: 'Start very soft, swell, then fade, without changing pitch or pressing.', midi: a.mid, hold: 7000, tone: true },
                    { prompt: 'Repeat the swell a little higher. Keep the crescendo smooth and round.', midi: a.highStart, hold: 7000, tone: true }
                ]
            },
            {
                id: 'legato',
                title: 'Legato line',
                blurb: 'Connect each note so the phrase sounds like one even line.',
                steps: [0, 2, 4, 2, 0].map((offset, index) => ({
                    prompt: index === 0
                        ? 'Start softly and keep the tone connected as you move.'
                        : 'Move to the next note without a break in the sound.',
                    midi: a.mid + offset,
                    hold: 2400,
                    tone: true
                }))
            },
            {
                id: 'trill',
                title: 'Lip trill siren',
                blurb: 'Slide through the voice so higher notes stay connected and easy.',
                steps: [
                    { prompt: 'Lip-trill from the low note upward, then come back down.', midi: a.low, hold: 6000, glide: true, tone: true },
                    { prompt: 'Repeat the siren and let the top feel lighter than the bottom.', midi: a.highStart, hold: 6000, glide: true, tone: true }
                ]
            },
            {
                id: 'straw',
                title: 'Straw phonation',
                blurb: 'A straw or lip buzz lowers pressure so the tone can stay free as you rise.',
                steps: [
                    { prompt: 'Hum through a straw or loosely closed lips on this pitch.', midi: a.mid, hold: 4000, tone: true },
                    { prompt: 'Keep the straw buzz and move one step higher.', midi: a.highStart, hold: 4000, tone: true },
                    { prompt: 'One more easy step up. Stop if the sound feels pressed.', midi: a.climb1, hold: 3500, tone: true }
                ]
            },
            {
                id: 'scale',
                title: 'Five-note scale',
                blurb: 'Match each step so classical lines stay in tune and even.',
                steps: [0, 2, 4, 5, 7, 5, 4, 2, 0].map((offset, index) => ({
                    prompt: index === 0 ? 'Start on the tonic with an easy, even tone.' : 'Move to the next scale tone and keep the same color.',
                    midi: a.mid + offset,
                    hold: 2200,
                    tone: true
                }))
            },
            {
                id: 'arpeggio',
                title: 'Opera arpeggio',
                blurb: 'Classical 1-3-5-8 patterns train lift into the upper octave.',
                steps: [0, 4, 7, 12, 7, 4, 0].map((offset) => ({
                    prompt: 'Sing the arpeggio tone with a tall vowel, easy breath, and a ringing sound.',
                    midi: Math.min(a.mid + offset, a.climb3 + 2),
                    hold: 2400,
                    tone: true
                }))
            },
            {
                id: 'climb',
                title: 'Upper extension',
                blurb: 'Climb by half steps only after the tone is already easy and even.',
                steps: [a.highStart, a.climb1, a.climb2, a.climb3].map((midi, index) => ({
                    prompt: index === 0
                        ? 'Begin just under your current top. Keep the same color, only lighter.'
                        : 'Step up a half step. If the note spreads or shouts, come back down.',
                    midi,
                    hold: 3000,
                    tone: true
                }))
            },
            {
                id: 'octave',
                title: 'Light octave slide',
                blurb: 'Connect a deeper tone to a lighter upper octave without losing ease.',
                steps: [
                    { prompt: 'Start on the lower pitch, then slide an octave up without a hard break.', midi: a.low, hold: 5000, glide: true, tone: true },
                    { prompt: 'Hold the upper octave softly, with the same ringing tone.', midi: a.low + 12, hold: 3000, tone: true }
                ]
            }
        ];
    }

    function renderExercises() {
        const exercises = buildExercises();
        exerciseGrid.innerHTML = '';
        exercises.forEach((exercise) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'exercise-card' + (selectedExercise?.id === exercise.id ? ' active' : '');
            card.innerHTML = `<h3>${exercise.title}</h3><p>${exercise.blurb}</p>`;
            card.addEventListener('click', () => selectExercise(exercise.id));
            exerciseGrid.appendChild(card);
        });
    }

    function selectExercise(id) {
        selectedExercise = buildExercises().find((exercise) => exercise.id === id);
        exerciseStage.classList.remove('hidden');
        exerciseTitle.textContent = selectedExercise.title;
        exercisePrompt.textContent = selectedExercise.steps[0].prompt;
        exerciseTarget.textContent = midiToNote(selectedExercise.steps[0].midi);
        exerciseStep.textContent = `1 / ${selectedExercise.steps.length}`;
        exerciseMatch.textContent = '--';
        exerciseScore.textContent = '--';
        exerciseProgress.style.width = '0%';
            exerciseCoach.textContent = selectedExercise.blurb + ' Start the mic, hear the target, then match it with an easy, even tone.';
        renderExercises();
    }

    function currentStep() {
        return selectedExercise?.steps[exerciseStepIndex];
    }

    async function playTargetTone() {
        const step = currentStep();
        if (!step) return;
        const ctx = audioContext || new (window.AudioContext || window.webkitAudioContext)();
        if (!audioContext) audioContext = ctx;
        if (toneOscillator) {
            try { toneOscillator.stop(); } catch {}
        }
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = midiToFreq(step.midi);
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        toneOscillator = osc;
        setTimeout(() => {
            try { osc.stop(); } catch {}
            if (toneOscillator === osc) toneOscillator = null;
        }, 900);
    }

    function updateExerciseMatch(noteInfo) {
        const step = currentStep();
        if (!step) return;
        const cents = centsOffTarget(noteInfo.frequency, step.midi);
        const matched = step.glide ? noteInfo.frequency > 70 : Math.abs(cents) <= 35;
        exerciseMatch.textContent = matched ? 'On target' : (cents > 0 ? 'Ease down' : 'Lift up');
        if (matched) {
            exerciseCoach.textContent = step.glide
                ? 'Keep the slide moving and connected. Let the top stay light.'
                : 'Good match. Hold the pitch and keep the tone easy and even.';
        } else if (!step.glide) {
            exerciseCoach.textContent = cents > 0
                ? 'You are above the target. Relax and settle onto a rounder pitch.'
                : 'You are under the target. Lift the pitch without getting louder.';
        }
    }

    function tickExercise(now) {
        if (!exerciseRunning) return;
        const step = currentStep();
        if (!step) {
            finishExercise();
            return;
        }
        const dt = exerciseLastTick ? now - exerciseLastTick : 16;
        exerciseLastTick = now;
        exerciseAttempts += 1;

        let matched = false;
        if (currentPitch) {
            const cents = centsOffTarget(currentPitch.frequency, step.midi);
            matched = step.glide ? true : Math.abs(cents) <= 35;
        }
        if (matched) {
            exerciseHoldMs += dt;
            exerciseHits += 1;
        }

        const holdRatio = Math.min(1, exerciseHoldMs / step.hold);
        const overall = ((exerciseStepIndex + holdRatio) / selectedExercise.steps.length) * 100;
        exerciseProgress.style.width = overall + '%';
        exerciseScore.textContent = Math.round((exerciseHits / Math.max(1, exerciseAttempts)) * 100) + '%';

        if (exerciseHoldMs >= step.hold) {
            exerciseStepIndex += 1;
            exerciseHoldMs = 0;
            if (exerciseStepIndex >= selectedExercise.steps.length) {
                finishExercise();
                return;
            }
            const next = currentStep();
            exercisePrompt.textContent = next.prompt;
            exerciseTarget.textContent = midiToNote(next.midi);
            exerciseStep.textContent = `${exerciseStepIndex + 1} / ${selectedExercise.steps.length}`;
            playTargetTone();
        }

        exerciseRaf = requestAnimationFrame(tickExercise);
    }

    async function startExercise() {
        if (!selectedExercise) return;
        const micReady = await startAnalysis();
        if (!micReady) return;
        exerciseRunning = true;
        exerciseStepIndex = 0;
        exerciseHoldMs = 0;
        exerciseLastTick = 0;
        exerciseHits = 0;
        exerciseAttempts = 0;
        startExerciseBtn.disabled = true;
        stopExerciseBtn.disabled = false;
        const step = currentStep();
        exercisePrompt.textContent = step.prompt;
        exerciseTarget.textContent = midiToNote(step.midi);
        exerciseStep.textContent = `1 / ${selectedExercise.steps.length}`;
        playTargetTone();
        exerciseRaf = requestAnimationFrame(tickExercise);
    }

    function stopExercise() {
        exerciseRunning = false;
        cancelAnimationFrame(exerciseRaf);
        startExerciseBtn.disabled = false;
        stopExerciseBtn.disabled = true;
        if (toneOscillator) {
            try { toneOscillator.stop(); } catch {}
            toneOscillator = null;
        }
    }

    function finishExercise() {
        const score = Math.round((exerciseHits / Math.max(1, exerciseAttempts)) * 100);
        stopExercise();
        exerciseProgress.style.width = '100%';
        exerciseScore.textContent = score + '%';
        exerciseMatch.textContent = 'Done';
        if (score >= 75) {
            exerciseCoach.textContent = 'Strong set. Repeat it once more with the same easy tone, then try legato or an opera arpeggio.';
        } else if (score >= 50) {
            exerciseCoach.textContent = 'Good work. Hear each target again and hold a steadier pitch before moving on.';
        } else {
            exerciseCoach.textContent = 'Stay with the easier drills. Match the hum first, then open to a vowel on the same pitch.';
        }
    }

    function setMode(mode) {
        document.querySelectorAll('.mode-tab').forEach((tab) => {
            tab.classList.toggle('active', tab.dataset.mode === mode);
        });
        document.querySelectorAll('.panel').forEach((panel) => {
            panel.classList.toggle('active', panel.id === `panel-${mode}`);
        });
        if (mode === 'exercises') renderExercises();
        if (mode === 'log') renderPracticeLog();
    }

    document.querySelectorAll('.mode-tab').forEach((tab) => {
        tab.addEventListener('click', () => setMode(tab.dataset.mode));
    });

    startBtn.addEventListener('click', startAnalysis);
    stopBtn.addEventListener('click', stopAnalysis);
    searchBtn.addEventListener('click', runSongSearch);
    songSearch.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') runSongSearch();
    });
    loadFileBtn.addEventListener('click', loadLocalFile);
    startSessionBtn.addEventListener('click', startSession);
    endSessionBtn.addEventListener('click', endSession);
    playToneBtn.addEventListener('click', playTargetTone);
    startExerciseBtn.addEventListener('click', startExercise);
    stopExerciseBtn.addEventListener('click', stopExercise);

    setupCanvas();
    window.addEventListener('resize', setupCanvas);
    renderSongs();
    renderExercises();
    renderPracticeLog();
    updateRangeHint();

    frequencyDisplay.textContent = '---';
    noteDisplay.textContent = '--';
    centsDisplay.textContent = '--';
    rangeDisplay.textContent = '--';
    pitchState.textContent = 'Mic off';
    tunerStatus.textContent = 'Mic off';
    tunerStatus.className = 'tuner-status';
})();
