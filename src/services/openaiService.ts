// AI Service — LLM integration layer
// Handles all AI API calls with streaming and JSON mode support
// Base URL: https://api.groq.com/openai/v1 (proxied via /api/groq in dev)

const API_URL = "/api/groq/openai/v1/chat/completions";
const MODEL = "llama-3.3-70b-versatile";
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;

function getApiKey(): string {
  const key = import.meta.env.VITE_GROQ_API_KEY;
  if (!key) {
    throw new Error(
      'VITE_GROQ_API_KEY is not set in your .env file. Add: VITE_GROQ_API_KEY="gsk_..."'
    );
  }
  return key;
}

/**
 * Retry helper with exponential backoff for 429 rate-limit errors.
 * The 70B model has stricter RPM limits, so we wait and retry.
 */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retries = MAX_RETRIES
): Promise<Response> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, init);

    if (res.status === 429 && attempt < retries) {
      // Parse Retry-After header if available, otherwise use exponential backoff
      const retryAfter = res.headers.get("retry-after");
      const delayMs = retryAfter
        ? parseInt(retryAfter, 10) * 1000
        : INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt);
      console.warn(
        `Rate limited (429). Retry ${attempt + 1}/${retries} after ${delayMs}ms...`
      );
      await new Promise((r) => setTimeout(r, delayMs));
      continue;
    }

    return res;
  }
  // Shouldn't reach here, but satisfy TypeScript
  throw new Error("Max retries exceeded for rate-limited request");
}

interface CallOpenAIOptions {
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
}

/**
 * Non-streaming OpenAI call. Supports optional JSON response format.
 */
export async function callOpenAI(
  systemPrompt: string,
  userPrompt: string,
  options: CallOpenAIOptions = {}
): Promise<string> {
  const { jsonMode = false, maxTokens = 4096, temperature = 0.2 } = options;

  const body: Record<string, unknown> = {
    model: MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    max_tokens: maxTokens,
    temperature,
  };

  if (jsonMode) {
    body.response_format = { type: "json_object" };
  }

  const res = await fetchWithRetry(API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getApiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error("AI API error:", res.status, errText);
    throw new Error(`AI service error: ${res.status}`);
  }

  const data = await res.json();
  return data.choices?.[0]?.message?.content || "";
}

/**
 * Streaming OpenAI call. Calls onChunk for each token.
 */
export async function callOpenAIStream(
  systemPrompt: string,
  userPrompt: string,
  onChunk: (chunk: string) => void,
  options: { maxTokens?: number; temperature?: number } = {}
): Promise<string> {
  const { maxTokens = 4096, temperature = 0.2 } = options;

  const res = await fetchWithRetry(API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getApiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      max_tokens: maxTokens,
      temperature,
      stream: true,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error("AI API error:", res.status, errText);
    throw new Error(`AI service error: ${res.status}`);
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let fullContent = "";
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newlineIdx: number;
    while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);

      if (!line || line.startsWith(":")) continue;
      const jsonStr = line.startsWith("data:") ? line.slice(5).trim() : line;
      if (!jsonStr || jsonStr === "[DONE]") continue;

      try {
        const parsed = JSON.parse(jsonStr);
        const token = parsed.choices?.[0]?.delta?.content || "";
        if (token) {
          fullContent += token;
          onChunk(token);
        }
      } catch {
        // skip non-JSON lines
      }
    }
  }

  // Flush remaining buffer
  if (buffer.trim()) {
    for (const line of buffer.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(":")) continue;
      const jsonStr = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
      if (!jsonStr || jsonStr === "[DONE]") continue;
      try {
        const parsed = JSON.parse(jsonStr);
        const token = parsed.choices?.[0]?.delta?.content || "";
        if (token) {
          fullContent += token;
          onChunk(token);
        }
      } catch {
        // skip
      }
    }
  }

  return fullContent;
}

/**
 * Extract text from a PDF File object using pdfjs-dist.
 */
export async function extractPdfText(file: File): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");

  // Use the bundled worker
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.mjs",
    import.meta.url
  ).toString();

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item: unknown) => {
        const textItem = item as { str?: string };
        return textItem.str || "";
      })
      .join(" ");
    pages.push(pageText);
  }

  return pages.join("\n\n");
}
