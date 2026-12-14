// Turns the small part of Markdown that models use into plain data. The page builds elements from it, never HTML.
export function inline(text) {
  const out = [], re = /\*\*(?=\S)(.+?)\*\*|__(?=\S)(.+?)__|`([^`]+)`|(?<![\w*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\w*])|\[([^\]]+)\]\([^)\s]+\)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const bold = m[1] ?? m[2];
    out.push(bold ? { tag: 'strong', text: bold } : m[3] ? { tag: 'code', text: m[3] } : m[4] ? { tag: 'em', text: m[4] } : m[5]);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
export function blocks(text) {
  const out = [], lines = text.replace(/\r/g, '').split('\n');
  let open = null; // the paragraph or list that the next line may continue
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (!line.trim()) { if (open?.type === 'p') open = null; else if (open) open.gap = true; continue; }
    if (/^\s*(```|([-*_])(\s*\2){2,}\s*$)/.test(line)) { open = null; continue; }
    if ((m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line))) { out.push({ type: 'h', text: inline(m[1]) }); open = null; continue; }
    if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1] ?? '')) {
      const table = { type: 'table', head: cells(line), rows: [] };
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) table.rows.push(cells(lines[i]));
      i--; out.push(table); open = null; continue;
    }
    if ((m = /^(\s*)(?:[-*•+]|(\d+)[.)])\s+(.+)$/.exec(line))) {
      const type = m[2] ? 'ol' : 'ul', item = { text: inline(m[3]), deep: m[1].length >= 2 };
      if (open && (open.type === type || (item.deep && open.items))) open.items.push({ ...item, bullet: type === 'ul' && open.type === 'ol' });
      else out.push(open = { type, start: Number(m[2] ?? 1), items: [item] });
      open.gap = false; continue;
    }
    if (open?.items && (!open.gap || /^\s{2,}/.test(line))) { open.items.at(-1).text.push(' ', ...inline(line.trim())); continue; }
    if (open?.type === 'p') open.lines.push(inline(line.trim()));
    else out.push(open = { type: 'p', lines: [inline(line.trim())] });
  }
  return out;
}
