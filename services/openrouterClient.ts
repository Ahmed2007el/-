/**
 * OpenRouter client service for streaming chat completions and generating images.
 */

export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface ImageGenerationParams {
  prompt: string;
  model: string;
  resolution?: string;
  aspect_ratio?: string;
  size?: string;
}

/**
 * Validates whether the API key format looks potentially valid
 */
export function isValidApiKey(key: string): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  return trimmed.length > 10;
}

/**
 * Call the OpenRouter API to fetch available models
 */
export async function fetchAvailableModels(apiKey: string): Promise<any[]> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/models', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${apiKey.trim()}`,
        'HTTP-Referer': window.location.origin,
        'X-Title': 'ChatGPT Clone Arabic',
      }
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch models: ${response.status}`);
    }

    const json = await response.json();
    return json.data || [];
  } catch (error) {
    console.error('Error fetching OpenRouter models:', error);
    return [];
  }
}

/**
 * Streams the chat completion from OpenRouter.
 * Calls onChunk with incremental content updates.
 */
export async function streamChatCompletion(
  apiKey: string,
  model: string,
  messages: Message[],
  onChunk: (text: string) => void,
  onComplete: (fullText: string) => void,
  onError: (error: any) => void,
  abortSignal?: AbortSignal
) {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey.trim()}`,
        'HTTP-Referer': window.location.origin,
        'X-Title': 'ChatGPT Clone Arabic',
      },
      body: JSON.stringify({
        model: model,
        messages: messages,
        stream: true,
      }),
      signal: abortSignal,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`OpenRouter API error (${response.status}): ${errText}`);
    }

    if (!response.body) {
      throw new Error('Readable stream not supported on this browser/response.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let accumulatedText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');

      // Keep the last partial line in the buffer
      buffer = lines.pop() || '';

      for (const line of lines) {
        const cleanedLine = line.trim();
        if (!cleanedLine) continue;
        if (cleanedLine === 'data: [DONE]') continue;

        if (cleanedLine.startsWith('data: ')) {
          const rawJson = cleanedLine.slice(6);
          try {
            const parsed = JSON.parse(rawJson);
            const chunk = parsed.choices?.[0]?.delta?.content || '';
            if (chunk) {
              accumulatedText += chunk;
              onChunk(chunk);
            }
          } catch (e) {
            // Might be a partial JSON line or non-standard payload, ignore or log
          }
        }
      }
    }

    // Process any remaining data in buffer
    if (buffer && buffer.startsWith('data: ')) {
      const rawJson = buffer.slice(6).trim();
      if (rawJson && rawJson !== '[DONE]') {
        try {
          const parsed = JSON.parse(rawJson);
          const chunk = parsed.choices?.[0]?.delta?.content || '';
          if (chunk) {
            accumulatedText += chunk;
            onChunk(chunk);
          }
        } catch (e) {}
      }
    }

    onComplete(accumulatedText);
  } catch (error: any) {
    if (error.name === 'AbortError') {
      // Stream aborted by user
      return;
    }
    onError(error);
  }
}

/**
 * Call the OpenRouter Image Generation API
 * Note: Since there are no general completely free image models natively on OpenRouter,
 * the user can run any specified image generation model.
 * We will request base64 results which OpenRouter supports.
 */
export async function generateImage(
  apiKey: string,
  params: ImageGenerationParams
): Promise<string> {
  const response = await fetch('https://openrouter.ai/api/v1/images/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey.trim()}`,
      'HTTP-Referer': window.location.origin,
      'X-Title': 'ChatGPT Clone Arabic',
    },
    body: JSON.stringify({
      model: params.model,
      prompt: params.prompt,
      n: 1,
      size: params.size || '1024x1024',
      response_format: 'b64_json'
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    let parsedErr;
    try {
      parsedErr = JSON.parse(errText);
    } catch (_) {}
    const errMsg = parsedErr?.error?.message || errText || `HTTP ${response.status}`;
    throw new Error(errMsg);
  }

  const json = await response.json();
  const b64Data = json.data?.[0]?.b64_json;
  const urlData = json.data?.[0]?.url;

  if (b64Data) {
    const mediaType = json.data?.[0]?.media_type || 'image/png';
    return `data:${mediaType};base64,${b64Data}`;
  } else if (urlData) {
    return urlData;
  } else {
    throw new Error('لم يتم إرجاع أي صورة في الاستجابة. يرجى التحقق من الرصيد أو النموذج.');
  }
}
