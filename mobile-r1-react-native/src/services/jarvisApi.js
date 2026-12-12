export function normalizeBaseUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}

export async function esp32Cmd(esp32Url, cmd) {
  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { ok: false, error: 'No ESP32 URL' };
  try {
    const res = await fetch(`${base}/api/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd }),
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function esp32Status(esp32Url) {
  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { connected: false };
  try {
    const res = await fetch(`${base}/api/status`);
    if (!res.ok) return { connected: false };
    const data = await res.json();
    return { connected: true, ...data };
  } catch {
    return { connected: false };
  }
}

export async function esp32SetBackend(esp32Url, backend, apiUrl, model, apiKey) {
  const base = normalizeBaseUrl(esp32Url);
  if (!base) return { ok: false };
  try {
    const payload = { backend };
    if (apiUrl) payload.api_url = apiUrl;
    if (model) payload.model = model;
    if (apiKey) payload.api_key = apiKey;
    const res = await fetch(`${base}/api/ai/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function sendAgentChat({ esp32Url, apiUrl, model, apiKey, messages, useEsp32Device }) {
  if (useEsp32Device) {
    const base = normalizeBaseUrl(esp32Url);
    const last = messages[messages.length - 1]?.content || '';
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: last }),
    });
    const data = await res.json();
    return data.reply || data.error || 'No reply from ESP32.';
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are Jarvis R1, a friendly AI companion paired with an ESP32 OLED rabbit buddy. Keep replies concise and helpful.',
        },
        ...messages.slice(-10),
      ],
      max_tokens: 300,
    }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
  }
  const data = await res.json();
  return data?.choices?.[0]?.message?.content?.trim() || 'Empty response.';
}
