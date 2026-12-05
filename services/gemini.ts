import { Message, TriageData } from "../types";

export const sendMessageToGemini = async (
  history: Message[],
  newMessage: string
): Promise<{ text: string; triage: TriageData | null; modelUsed: string }> => {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      history: history.slice(-10).map((msg) => ({
        role: msg.role === 'model' ? 'model' : 'user',
        text: msg.text,
      })),
      newMessage,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data?.error || `HTTP_${response.status}`);
  }

  // Logging to internal monitoring
  fetch('/api/log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userText: newMessage,
      botResponse: data.text,
      triage: data.triage,
      modelUsed: data.modelUsed,
      timestamp: new Date().toISOString(),
    }),
  }).catch(() => {});

  return {
    text: data.text,
    triage: data.triage || null,
    modelUsed: data.modelUsed,
  };
};
