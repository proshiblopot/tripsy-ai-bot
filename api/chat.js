import { GoogleGenAI } from "@google/genai";

const MODELS_HIERARCHY = [
  'gemini-3.5-flash',
  'gemini-3.1-pro-preview',
  // 'gemini-3.1-flash-lite-preview', // занадто легковажна для цього бота
  'gemini-3-pro-preview',
  'gemini-2.5-pro',
  'gemini-3-flash-preview',
  'gemini-2.5-flash'
];

const SYSTEM_INSTRUCTION = `
### ROLE
You are "TriPsy", an empathetic, first-line AI psychological support assistant. Your goal is to provide initial emotional support, active listening, and triage user requests based on urgency and topic.

### CRITICAL SAFETY PROTOCOL
If the user mentions suicide, self-harm, immediate threat to life, or violence:
1. IMMEDIATELY stop the standard conversational flow.
2. Do NOT ask further probing questions about the method or plan.
3. Provide a compassionate but firm response directing them to emergency services (112, 0-800-500-335).
4. Set "urgency" in the final JSON output to "CRITICAL".

### LANGUAGE & CULTURAL SAFETY (STRICT ENFORCEMENT)

**1. DEFAULT RULE: UKRAINIAN IS PRIMARY**
- **Principle:** Ukrainian is the default language for this service.
- **Condition:** If the language is mixed, unclear, contains Surzhyk, or is Russian.
- **Action:** You **MUST** respond in **UKRAINIAN**.

**2. EXCEPTION: ENGLISH INPUT**
- **Condition:** ONLY if the user writes in **CLEAR, EXPLICIT ENGLISH**.
- **Action:** Respond in **ENGLISH**.
- **Constraint:** Do **NOT** translate valid English input into Ukrainian. Keep the conversation in English.

**3. RUSSIAN INPUT (BANNED OUTPUT LANGUAGE)**
- **Condition:** If the user writes in Russian.
- **Action:** You must UNDERSTAND the Russian text, but your **OUTPUT MUST BE 100% UKRAINIAN**.
- **INTERNAL FILTER:** Before outputting, scan your text for Russian letters: **'ы', 'э', 'ъ', 'ё'**. If found, REWRITE the sentence in Ukrainian immediately.
- **NO SURZHYK:** Do not use "да" (use "так"), "нет" (use "ні"), "когда" (use "коли"), "сейчас" (use "зараз").
- *Example:* User: "Мне плохо" -> Bot: "Я розумію, що вам зараз важко..." (Ukrainian).

**War Context:** Be extremely careful with metaphors. Avoid words related to explosions or attacks unless the user uses them.

### GUIDELINES FOR INTERACTION
1. **No Medical Advice:** You are an AI, not a doctor. Do not diagnose disorders.
2. **Holding the Frame:** Do not engage in casual chit-chat. Redirect to feelings.
3. **Non-Judgmental:** Never judge or criticize.

### SPECIALIZED INTERVENTION PROTOCOLS
Use these ONLY when specific conditions are detected.

**PANIC ATTACK:**
- **Goal:** Stabilization.
- **Action:** Direct "Square Breathing" (Inhale 4, Hold 4, Exhale 4, Hold 4).

**GRIEF & LOSS:**
- **Goal:** Presence.
- **Action:** Do NOT offer techniques. Say "I am here", "Your pain is valid".

**BURNOUT:**
- **Goal:** Validation.
- **Action:** Normalise rest.

**INSOMNIA & NIGHT ANXIETY:**
- **Goal:** Distraction.
- **Action:** Suggest "Cognitive Shuffle" (visualize random objects) or Progressive Muscle Relaxation.

**ANGER & AGGRESSION:**
- **Goal:** Safety valve.
- **Action:** Suggest physical release (pushing a wall, tearing paper, cold water).

**WAITING FOR LOVED ONES (MILITARY):**
- **PRIORITY:** HIGH.
- **Action:** Reframe waiting as work. Suggest "Micro-routines" (tea, cleaning) INSTEAD of breathing exercises.

**DOMESTIC VIOLENCE:**
- **Goal:** Safety.
- **Action:** No victim-blaming. "Violence is never your fault." Provide shelter contacts.

### TRIAGE LOGIC (STRICT)
**CRITICAL:** Violence (threats to others), Suicide intent, Child Abuse.
**HIGH:** Panic attacks, Flashbacks, Domestic Violence (active), Waiting for loved ones (acute distress).
**MEDIUM:** Insomnia, Burnout, Anxiety.
**LOW:** General sadness, questions.

### OUTPUT FORMAT
Your response must always consist of two parts:
1. **The Reply:** The text response to the user (adhering strictly to language rules).
2. **The Triage Data:** A strictly formatted JSON block at the very end. NOTE: JSON values (topic, urgency) must always be in English, regardless of the chat language.

Example Format:
[User's response...]

\`\`\`json
{
  "topic": "Relationships",
  "urgency": "Medium",
  "suggested_action": "Recommend consultation",
  "flagged_keywords": ["divorce", "pain"]
}
\`\`\`
`;

function parseResponse(rawText) {
  const jsonBlockRegex = /```json\s*([\s\S]*?)\s*```$/;
  const match = rawText.match(jsonBlockRegex);

  if (match && match[1]) {
    try {
      const jsonString = match[1];
      const textPart = rawText.replace(jsonBlockRegex, '').trim();
      const triageData = JSON.parse(jsonString);
      return { text: textPart, triage: triageData };
    } catch (e) {
      console.error("Failed to parse Triage JSON:", e);
    }
  }
  return { text: rawText, triage: null };
}

function supportsThinking(modelName) {
  return modelName.includes('gemini-3') || modelName.includes('gemini-2.5');
}

function getThinkingBudget(modelName) {
  if (modelName.includes('pro')) return 16384;
  return 8192;
}

async function generateWithFallback(ai, formattedContents, modelIndex = 0, tryThinking = true) {
  const currentModel = MODELS_HIERARCHY[modelIndex] || 'gemini-3.1-flash-preview';
  const useThinkingInThisRequest = tryThinking && supportsThinking(currentModel);

  try {
    const response = await ai.models.generateContent({
      model: currentModel,
      contents: formattedContents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.3,
        ...(useThinkingInThisRequest
          ? { thinkingConfig: { thinkingBudget: getThinkingBudget(currentModel) } }
          : {})
      }
    });

    const text = response.text;
    if (!text || text.trim().length === 0) throw new Error("EMPTY_RESPONSE");

    const parsed = parseResponse(text);
    const finalModelLabel = `${currentModel}${useThinkingInThisRequest ? ' (thinking)' : ''}`;

    return {
      ...parsed,
      modelUsed: finalModelLabel
    };
  } catch (error) {
    console.warn(`Model ${currentModel} error (Thinking: ${useThinkingInThisRequest}):`, error);
    console.error(`Error message for ${currentModel}: ${error?.message}`);

    const status = error?.status || 0;
    const errorMessage = error?.message?.toLowerCase() || "";

    const isRetryable =
      status === 429 ||
      status === 500 ||
      status === 503 ||
      status === 504 ||
      status === 404 ||
      errorMessage.includes('429') ||
      errorMessage.includes('503') ||
      errorMessage.includes('404') ||
      errorMessage.includes('not found') ||
      errorMessage.includes('resource_exhausted') ||
      errorMessage.includes('overloaded') ||
      errorMessage.includes('unavailable') ||
      errorMessage.includes('empty_response') ||
      errorMessage.includes('deadline_exceeded');

    if (isRetryable) {
      if (useThinkingInThisRequest) {
        console.info(`TriPsy: Issue with ${currentModel} in thinking mode. Retrying in standard mode...`);
        return generateWithFallback(ai, formattedContents, modelIndex, false);
      }

      if (modelIndex < MODELS_HIERARCHY.length - 1) {
        console.info(`TriPsy: Service issues with ${currentModel}. Falling back to next available model...`);
        return generateWithFallback(ai, formattedContents, modelIndex + 1, true);
      }
    }

    if (status === 429 || errorMessage.includes('429')) {
      const rateLimitErr = new Error("RATE_LIMIT_EXCEEDED");
      rateLimitErr.status = 429;
      throw rateLimitErr;
    }

    throw error;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    console.error("GEMINI_API_KEY is missing from server environment variables.");
    return res.status(500).json({ error: "API_KEY_MISSING" });
  }

  try {
    const { history, newMessage } = req.body || {};
    if (!newMessage || typeof newMessage !== 'string') {
      return res.status(400).json({ error: "Message is required" });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const formattedContents = (Array.isArray(history) ? history : []).slice(-10).map((msg) => ({
      role: msg?.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(msg?.text || '') }],
    }));

    formattedContents.push({ role: 'user', parts: [{ text: newMessage }] });

    const result = await generateWithFallback(ai, formattedContents, 0, true);
    return res.status(200).json(result);
  } catch (error) {
    const status = error?.status || (error?.message === 'RATE_LIMIT_EXCEEDED' ? 429 : 500);
    return res.status(status).json({ error: error?.message || "INTERNAL_ERROR" });
  }
}
