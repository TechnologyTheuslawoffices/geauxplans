/** Word-level diff for the template editor (same algorithm as the backend's docxModel.diffText). */

export interface DiffPiece {
  kind: 'same' | 'del' | 'add';
  text: string;
}

const tokens = (s: string) => s.split(/(\s+)/).filter((t) => t !== '');

export function diffWords(before: string, after: string): DiffPiece[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : [];
  const ta = tokens(before);
  const tb = tokens(after);
  let pre = 0;
  while (pre < ta.length && pre < tb.length && ta[pre] === tb[pre]) pre++;
  let post = 0;
  while (post < ta.length - pre && post < tb.length - pre && ta[ta.length - 1 - post] === tb[tb.length - 1 - post]) post++;
  const a = ta.slice(pre, ta.length - post);
  const b = tb.slice(pre, tb.length - post);
  const out: DiffPiece[] = [];
  const push = (kind: DiffPiece['kind'], text: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  if (pre) push('same', ta.slice(0, pre).join(''));
  const n = a.length;
  const m = b.length;
  if (n * m > 1000000) {
    if (n) push('del', a.join(''));
    if (m) push('add', b.join(''));
  } else {
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        push('same', a[i]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', a[i++]);
      else push('add', b[j++]);
    }
    while (i < n) push('del', a[i++]);
    while (j < m) push('add', b[j++]);
  }
  if (post) push('same', ta.slice(ta.length - post).join(''));
  return out;
}
