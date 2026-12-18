export interface AiChatTurn {
  question: string;
  answer: string;
}

export const AI_QUESTION_LIMIT = 4000;
export const AI_HISTORY_TURNS = 30;
export const AI_HISTORY_CHAR_LIMIT = 32_000;

export function recentChatHistory(value: unknown): AiChatTurn[] | null {
  if (!Array.isArray(value)) return null;
  const turns: AiChatTurn[] = [];
  let remaining = AI_HISTORY_CHAR_LIMIT;
  // 从最近一轮往前保留连续问答，避免只带上半轮而丢失指代。
  for (const turn of value.slice(-AI_HISTORY_TURNS).reverse()) {
    if (typeof turn?.question !== 'string' || typeof turn?.answer !== 'string') return null;
    const question = turn.question.trim().slice(0, AI_QUESTION_LIMIT);
    let answer = turn.answer.trim();
    if (!question || !answer) return null;
    if (question.length + answer.length > remaining) {
      if (turns.length > 0) break;
      const note = '\n…（上一轮回复过长，已缩短）';
      answer = answer.slice(0, remaining - question.length - note.length) + note;
    }
    turns.push({ question, answer });
    remaining -= question.length + answer.length;
    if (remaining === 0) break;
  }
  return turns.reverse();
}
