#!/usr/bin/env node

/**
 * OpenCode Kilo Gateway Free Models Patcher
 *
 * Fetches free models from Kilo Gateway, health-checks them directly against the
 * gateway API, and updates your global OpenCode config (~/.config/opencode/opencode.jsonc
 * or opencode.json) using native OpenCode v2 provider config (or v1 with --v1).
 *
 * USAGE:
 *   node patch.js
 *   node patch.js --skip-healthcheck
 *   node patch.js --v1
 *   node patch.js --config /path/to/opencode.jsonc
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_DIR = path.join(os.homedir(), '.config', 'opencode');
const KILO_BASE_URL = 'https://api.kilo.ai/api/gateway';
const KILO_MODELS_API = `${KILO_BASE_URL}/models`;
const KILO_CHAT_API = `${KILO_BASE_URL}/chat/completions`;

function parseArgs(argv) {
  const opts = {
    configPath: null,
    v1: false,
    skipHealthcheck: Boolean(process.env.SKIP_HEALTHCHECK),
    timeoutMs: 30000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--v1') {
      opts.v1 = true;
    } else if (arg === '--skip-healthcheck') {
      opts.skipHealthcheck = true;
    } else if (arg === '--config' && argv[i + 1]) {
      opts.configPath = path.resolve(argv[++i]);
    } else if (arg === '--timeout' && argv[i + 1]) {
      opts.timeoutMs = Number(argv[++i]) || 25000;
    } else if (arg === '-h' || arg === '--help') {
      console.log(`Usage: node patch.js [options]
  --config <path>      Target OpenCode config file (default: auto-detect opencode.jsonc or opencode.json)
  --v1                 Write legacy OpenCode v1 schema (provider / npm / options)
  --skip-healthcheck   Skip live gateway health checks (same as SKIP_HEALTHCHECK=1)
  --timeout <ms>       Per-model health check timeout in ms (default: 25000)`);
      process.exit(0);
    }
  }
  return opts;
}

function resolveConfigPath(explicitPath, useV1) {
  if (explicitPath) return explicitPath;
  const jsoncPath = path.join(CONFIG_DIR, 'opencode.jsonc');
  const jsonPath = path.join(CONFIG_DIR, 'opencode.json');
  if (fs.existsSync(jsoncPath)) return jsoncPath;
  if (fs.existsSync(jsonPath)) return jsonPath;
  return useV1 ? jsonPath : jsoncPath;
}

function stripJsonc(text) {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < text.length) {
        out += text[++i];
      } else if (ch === '"') {
        inString = false;
      }
      i++;
    } else if (ch === '"') {
      inString = true;
      out += ch;
      i++;
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  // Drop trailing commas before } or ] outside strings
  let cleaned = '';
  inString = false;
  for (let idx = 0; idx < out.length; idx++) {
    const ch = out[idx];
    if (inString) {
      cleaned += ch;
      if (ch === '\\' && idx + 1 < out.length) {
        cleaned += out[++idx];
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
      cleaned += ch;
    } else if (ch === ',') {
      let next = idx + 1;
      while (next < out.length && /\s/.test(out[next])) next++;
      if (out[next] === '}' || out[next] === ']') continue;
      cleaned += ch;
    } else {
      cleaned += ch;
    }
  }
  return cleaned;
}

function requestJson(method, url, body, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method,
        headers: {
          'User-Agent': 'free-kilo-gateway/2.0',
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode, body: data });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function fetchKiloModels(timeoutMs = 20000) {
  const res = await requestJson('GET', KILO_MODELS_API, null, timeoutMs);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Kilo Gateway models API returned HTTP ${res.status}`);
  }
  const json = JSON.parse(res.body);
  return json.data || [];
}

function isFree(pricing) {
  if (!pricing) return false;
  const promptPrice = parseFloat(pricing.prompt || '0');
  const completionPrice = parseFloat(pricing.completion || '0');
  return promptPrice === 0 && completionPrice === 0;
}

function filterFreeModels(models) {
  return models.filter((model) => {
    const pricing = model.pricing || {};
    const hasFreePricing = isFree(pricing);
    const name = model.name || model.id || '';
    const hasFreeInName = name.toLowerCase().includes('free');
    return hasFreePricing && hasFreeInName;
  });
}

function modelIdToSlug(id) {
  return id.replace(/[:/]/g, '-').toLowerCase();
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
}

async function checkModelHealth(model, timeoutMs = 30000) {
  let lastResult = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await requestJson(
        'POST',
        KILO_CHAT_API,
        {
          model: model.id,
          messages: [{ role: 'user', content: 'What is 2+2? Reply with only the number.' }],
          max_tokens: 512,
        },
        timeoutMs
      );
      if (res.status !== 200) {
        let detail = res.body.slice(0, 120).replace(/\s+/g, ' ');
        try {
          const parsed = JSON.parse(res.body);
          if (parsed.error?.message) detail = parsed.error.message.slice(0, 120);
        } catch {}
        lastResult = { model, ok: false, note: `HTTP ${res.status}: ${detail}` };
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          return lastResult;
        }
        continue;
      }
      const parsed = JSON.parse(res.body);
      const content = parsed.choices?.[0]?.message?.content ?? '';
      if (String(content).includes('4')) {
        return { model, ok: true, note: 'ok' };
      }
      return { model, ok: false, note: `unexpected response: ${JSON.stringify(String(content).slice(0, 80))}` };
    } catch (err) {
      lastResult = { model, ok: false, note: err.message };
    }
  }
  return lastResult;
}

function buildV2Provider(freeModels) {
  const models = {};
  for (const model of freeModels) {
    const slug = modelIdToSlug(model.id);
    const entry = {
      modelID: model.id,
      name: model.name || model.id,
    };
    if (model.context_length) {
      entry.limit = {
        context: model.context_length,
        output: model.top_provider?.max_completion_tokens || 32000,
      };
    }
    if (model.architecture?.input_modalities) {
      entry.capabilities = {
        input: model.architecture.input_modalities,
        output: model.architecture.output_modalities || ['text'],
      };
    }
    models[slug] = entry;
  }
  return {
    package: '@opencode/ai/providers/openai-compatible',
    name: 'Kilo Gateway',
    settings: {
      baseURL: KILO_BASE_URL,
    },
    models,
  };
}

function buildV1Provider(freeModels) {
  const models = {};
  for (const model of freeModels) {
    const slug = modelIdToSlug(model.id);
    const entry = {
      id: model.id,
      name: model.name || model.id,
    };
    if (model.context_length) {
      entry.limit = {
        context: model.context_length,
        output: model.top_provider?.max_completion_tokens || 32000,
      };
    }
    if (model.architecture?.input_modalities) {
      entry.modalities = {
        input: model.architecture.input_modalities,
        output: model.architecture.output_modalities || ['text'],
      };
    }
    models[slug] = entry;
  }
  return {
    npm: '@ai-sdk/openai-compatible',
    name: 'Kilo Gateway',
    options: {
      baseURL: KILO_BASE_URL,
    },
    models,
  };
}

function updateConfig(config, freeModels, { v1 = false } = {}) {
  if (v1) {
    if (!config.provider) config.provider = {};
    config.provider.kilogateway = buildV1Provider(freeModels);
    return config;
  }

  if (!config.providers) config.providers = {};
  config.providers.kilogateway = buildV2Provider(freeModels);

  // Drop legacy v1 kilogateway block if present so OpenCode v2 sees a single provider definition.
  if (config.provider && config.provider.kilogateway) {
    delete config.provider.kilogateway;
    if (Object.keys(config.provider).length === 0) {
      delete config.provider;
    }
  }

  return config;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const configPath = resolveConfigPath(opts.configPath, opts.v1);

  console.log('[INFO] Fetching free models from Kilo Gateway...');
  const models = await fetchKiloModels(opts.timeoutMs);
  const candidates = filterFreeModels(models);
  console.log(`[INFO] Found ${models.length} total models, ${candidates.length} free candidates`);

  let working = candidates;
  if (opts.skipHealthcheck) {
    console.log('[INFO] Skipping live health checks (--skip-healthcheck / SKIP_HEALTHCHECK)');
  } else {
    console.log('[INFO] Running health checks against Kilo Gateway...');
    const results = await runWithConcurrency(candidates, 3, (m) => checkModelHealth(m, opts.timeoutMs));
    working = [];
    for (const r of results) {
      console.log(`  [${r.ok ? 'OK' : 'SKIP'}] ${r.model.id} (${r.note})`);
      if (r.ok) working.push(r.model);
    }
  }

  if (working.length === 0) {
    console.error('[ERROR] No working free models found. Existing config was left unchanged.');
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let config;
  if (fs.existsSync(configPath)) {
    config = JSON.parse(stripJsonc(fs.readFileSync(configPath, 'utf8')));
    console.log(`[INFO] Updating existing config at ${configPath}...`);
  } else {
    config = { $schema: 'https://opencode.ai/config.json' };
    console.log(`[INFO] Creating new config at ${configPath}...`);
  }

  const updatedConfig = updateConfig(config, working, { v1: opts.v1 });
  const tmpPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(updatedConfig, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmpPath, configPath);

  console.log(`[SUCCESS] Updated ${configPath} with ${working.length} working Kilo Gateway models (${opts.v1 ? 'v1' : 'v2'} schema).`);
  console.log('');
  console.log('[INFO] Usage examples:');
  for (const m of working.slice(0, 4)) {
    console.log(`  opencode run "your prompt" --model=kilogateway/${modelIdToSlug(m.id)}`);
  }
  console.log('');
  console.log('[INFO] Run this script anytime to refresh free models:');
  console.log(`  node ${__filename}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('[ERROR]', error.message);
    process.exit(1);
  });
}

module.exports = {
  updateConfig,
  fetchKiloModels,
  filterFreeModels,
  stripJsonc,
  modelIdToSlug,
  checkModelHealth,
};
