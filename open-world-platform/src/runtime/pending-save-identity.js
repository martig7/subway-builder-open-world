// Subway Builder 1.8 exposes pending saves as JSON text. Only the native loader
// needs the simulation graph. Walk past nested values without allocating them,
// even when the host writes identity fields after data or timelapse.
const fields = new Set(['id', 'path', 'name', 'timestamp', 'gameSessionId', 'cityCode', 'cityUid']);

function valueEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      while (++i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
      }
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (!depth) return i;
      depth--;
    } else if (!depth && c === ',') return i;
  }
  throw new SyntaxError('Incomplete native pending save');
}

export function pendingSaveIdentity(text) {
  if (text == null || text === 'null') return null;
  const info = {};
  let i = 0;
  const skipSpace = () => { while (text.charCodeAt(i) <= 32) i++; };
  skipSpace();
  if (text[i++] !== '{') throw new SyntaxError('Invalid pending save');
  skipSpace();
  while (text[i] !== '}') {
    const start = i;
    if (text[i++] !== '"') throw new SyntaxError('Invalid pending save field');
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') i++;
      i++;
    }
    const key = JSON.parse(text.slice(start, ++i));
    skipSpace();
    if (text[i++] !== ':') throw new SyntaxError('Invalid pending save field');
    skipSpace();
    const end = valueEnd(text, i);
    if (fields.has(key)) {
      if (end - i > 65536 || text[i] === '{' || text[i] === '[') throw new SyntaxError('Invalid save identity');
      info[key] = JSON.parse(text.slice(i, end));
    } else if (key === 'metadata' && end - i <= 65536
        && text.slice(i, end).includes('"openWorldNativeRecovery"')) {
      const recovery = JSON.parse(text.slice(i, end))?.openWorldNativeRecovery;
      if (recovery) info.metadata = { openWorldNativeRecovery: recovery };
    }
    i = end;
    if (text[i] === ',') { i++; skipSpace(); }
    else if (text[i] !== '}') throw new SyntaxError('Invalid pending save delimiter');
  }
  return info;
}

export async function readPendingIdentity(electron) {
  if (electron.__openWorldGetPendingSaveInfo) return electron.__openWorldGetPendingSaveInfo();
  if (!electron.getPendingSaveJson) return electron.getPendingSave();
  const result = await electron.getPendingSaveJson();
  if (!result?.success) return { success: false, error: result?.error };
  return { success: true, data: pendingSaveIdentity(result.json) };
}
