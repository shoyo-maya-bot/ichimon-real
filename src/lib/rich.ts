// 問題文・解説の **太字** だけを読み取る。HTML としては扱わない（画面には textContent で入れる）
export interface RichToken {
  text: string;
  bold: boolean;
}

export function richTokens(text: string): RichToken[] {
  const out: RichToken[] = [];
  const parts = text.split("**");
  // ** が奇数個なら最後の ** は文字のまま残す
  const balanced = parts.length % 2 === 1;
  parts.forEach((part, i) => {
    const isLastUnpaired = !balanced && i === parts.length - 1;
    if (isLastUnpaired) {
      const prev = out.at(-1);
      const piece = `**${part}`;
      if (prev && !prev.bold) prev.text += piece;
      else out.push({ text: piece, bold: false });
      return;
    }
    if (part === "") return;
    out.push({ text: part, bold: i % 2 === 1 });
  });
  return out;
}

/** 太字の印を取り除いた文 */
export function plainText(text: string): string {
  return richTokens(text)
    .map((t) => t.text)
    .join("");
}
