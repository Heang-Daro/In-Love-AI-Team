import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const apiKey = process.env.GEMINI_API_KEY?.trim();
const [sourceArg, consentArg, displayNameArg] = process.argv.slice(2);

if (!apiKey) {
  console.error('Error: GEMINI_API_KEY is required in .env or environment.');
  process.exit(1);
}

if (!sourceArg || !consentArg) {
  console.error('Usage: node scripts/create-replicated-voice.mjs <source.wav> <consent.wav> [displayName]');
  process.exit(1);
}

const sourcePath = path.resolve(sourceArg);
const consentPath = path.resolve(consentArg);

if (!fs.existsSync(sourcePath)) {
  console.error(`Error: source audio not found: ${sourcePath}`);
  process.exit(1);
}
if (!fs.existsSync(consentPath)) {
  console.error(`Error: consent audio not found: ${consentPath}`);
  process.exit(1);
}

function detectAudioMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.ogg' || ext === '.oga') return 'audio/ogg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.webm') return 'audio/webm';
  return 'audio/wav';
}

const sourceB64 = fs.readFileSync(sourcePath).toString('base64');
const consentB64 = fs.readFileSync(consentPath).toString('base64');
const sourceMime = detectAudioMime(sourcePath);
const consentMime = detectAudioMime(consentPath);
const displayName = displayNameArg?.trim() || 'InLove Creator Voice';

const res = await fetch('https://generativelanguage.googleapis.com/v1beta/voices', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-goog-api-key': apiKey,
  },
  body: JSON.stringify({
    store: true,
    voice: {
      model: 'gemini-3.8-flash-tts',
      type: 'replicated',
      display_name: displayName,
      replicated: {
        source_audio: {
          mime_type: sourceMime,
          data: sourceB64,
        },
        consent_audio: {
          mime_type: consentMime,
          data: consentB64,
        },
      },
    },
  }),
});

const raw = await res.text();
if (!res.ok) {
  console.error(`Gemini Voices API failed (${res.status}):\n${raw}`);
  process.exit(1);
}

const data = JSON.parse(raw);
const voiceId = data.id || data.voice?.id || data.name;
console.log('Created Replicated Voice successfully!');
console.log(`Voice ID: ${voiceId}`);
console.log('\nAdd these to Render Environment Variables:');
console.log(`GEMINI_TTS_VOICE_MALE=${voiceId}`);
console.log('GEMINI_TTS_DEFAULT_GENDER=male');
