const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createFavoriteVoices } = require('../backend/models/device-favorite-voices');
const fishTts = require('../backend/models/fish-audio-tts');

function makeTempFavorites() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-voices-test-'));
    const favId = '11111111111111111111111111111111';
    const fetchImpl = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            _id: favId,
            type: 'tts',
            state: 'trained',
            visibility: 'public',
            title: '温柔主播测试音',
            author: { nickname: 'tester' },
            samples: [{ audio: 'https://cdn.fish.audio/demo.mp3' }]
        })
    });
    const favorites = createFavoriteVoices({ fetchImpl, directory: () => dir });
    return { dir, favId, favorites };
}

test('read-aloud exposes official + own + favorite Fish voices and persists server selection', async () => {
    const { dir, favId, favorites } = makeTempFavorites();
    try {
        const ownId = '22222222222222222222222222222222';
        await favorites.add('alice', favId, []);

        const creator = {
            OFFICIAL_VOICES: [
                { id: '74c6aba5cbf94a15bbdc547ffce5cb38', name: '语彤', nameEn: 'Yutong', title: '语彤 Yutong', isDefault: true },
                { id: 'fdc29e5149ea49c7b21c2556c5f05ce2', name: '建国', nameEn: 'Jianguo', title: '建国 Jianguo' }
            ],
            canUseVoiceCreator: async () => true,
            getApiKey: async () => 'fake-fish-key'
        };
        const ownVoices = {
            list: async () => [{ id: ownId, name: '我的克隆音', own: true }]
        };
        const user = { username: 'alice', role: 'admin', isSuper: true };

        const initial = await fishTts.getReadAloudStatus(user, { creator, ownVoices, favorites });
        assert.equal(initial.enabled, true);
        assert.equal(initial.voices.length, 4);
        assert.equal(initial.voices.find(v => v.id === ownId)?.source, 'own');
        assert.equal(initial.voices.find(v => v.id === favId)?.source, 'favorite');
        assert.equal(initial.selectedVoiceId, '74c6aba5cbf94a15bbdc547ffce5cb38');

        // Persist favorite voice as server default and verify hardware device sync
        const syncedDevices = [];
        const deviceKeys = {
            setVoiceForUser: async (username, vid) => { syncedDevices.push({ username, vid }); }
        };
        const updated = await fishTts.setReadAloudVoice(user, favId, { creator, ownVoices, favorites, deviceKeys });
        assert.equal(updated.selectedVoiceId, favId);
        assert.equal(await favorites.getSelectedVoice('alice'), favId);
        assert.deepEqual(syncedDevices, [{ username: 'alice', vid: favId }]);

        // Synthesize without explicit voice uses server-saved favorite Fish voice
        let sentBody = null;
        const fakeStreamFetch = async (_url, opts) => {
            sentBody = JSON.parse(opts.body);
            return {
                ok: true,
                status: 200,
                body: {
                    async *[Symbol.asyncIterator]() {
                        yield Buffer.from('ID3fake-mp3-bytes');
                    }
                }
            };
        };
        const synth = await fishTts.synthesizeFishAudio(
            { text: '测试朗读', user },
            { creator, ownVoices, favorites, fetchImpl: fakeStreamFetch }
        );
        assert.equal(synth.provider, 'fish-audio');
        assert.equal(sentBody.reference_id, favId);

        // Legacy mobile persona alias ("charon") still maps cleanly to 建国
        await fishTts.synthesizeFishAudio(
            { text: '测试旧音色别名', voice: 'Charon', user },
            { creator, ownVoices, favorites, fetchImpl: fakeStreamFetch }
        );
        assert.equal(sentBody.reference_id, 'fdc29e5149ea49c7b21c2556c5f05ce2');

        // Removing the selected favorite resets selectedVoiceId gracefully
        await favorites.remove('alice', favId);
        assert.equal(await favorites.getSelectedVoice('alice'), '');
        const afterRemove = await fishTts.getReadAloudStatus(user, { creator, ownVoices, favorites });
        assert.equal(afterRemove.selectedVoiceId, '74c6aba5cbf94a15bbdc547ffce5cb38');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
