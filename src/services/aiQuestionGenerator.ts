import { MongoTopic, Question, DifficultyLevel, CurriculumLevel, QuestionType } from '../types';
import { sanitizeQuestion } from './storage';
import { reportSystemIncident } from './incidentService';

export interface GenerationOptions {
  topic?: MongoTopic;
  level?: CurriculumLevel;
  difficulty?: DifficultyLevel;
  type?: QuestionType;
  datasetName?: string;
  count?: number;
  existingQuestionsToAvoid?: string[];
}

/**
 * Tests a Gemini API key with a fast ping request using gemini-3.8-flash.
 */
export async function testGeminiConnection(apiKey: string): Promise<{ success: boolean; message: string; model?: string }> {
  if (!apiKey || !apiKey.trim()) {
    return { success: false, message: 'Please enter a Gemini API Key to test.' };
  }
  const testModels = ['gemini-3.8-flash', 'gemini-3-flash-preview'];
  let lastErr = '';

  for (const model of testModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey.trim()}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Respond with JSON: {"status": "ok"}' }] }],
          generationConfig: {
            responseMimeType: 'application/json'
          }
        })
      });

      if (res.ok) {
        return { success: true, message: `Connection verified! Model ${model} is active and operational.`, model };
      }

      const errText = await res.text().catch(() => '');
      lastErr = `HTTP ${res.status}: ${errText.slice(0, 150)}`;
    } catch (err: any) {
      lastErr = err.message || 'Connection failed.';
    }
  }

  return { success: false, message: lastErr };
}

/**
 * Generates dynamic, AI-synthesized practical MongoDB questions on the fly.
 * Uses the server to generate and save each batch.
 */
export async function generateAiDynamicQuestions(options: GenerationOptions = {}): Promise<Question[]> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    const response = await fetch('/api/generate-questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ topic: options.topic, level: options.level, difficulty: options.difficulty, count: options.count, datasetName: options.datasetName, existingQuestionsToAvoid: options.existingQuestionsToAvoid?.slice(-6).map(title => title.slice(0, 300)) })
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      let errText = await response.text().catch(() => '');
      let msg = `Failed (HTTP ${response.status})`;
      try {
        const errJson = JSON.parse(errText);
        if (errJson.message) msg = errJson.message;
      } catch {
        if (errText) msg += ' - ' + errText.substring(0, 100);
      }
      throw new Error(msg);
    }

    const data = await response.json();
    if (data.success && data.questions && data.questions.length > 0) {
      return data.questions.map((q: any, idx: number) => sanitizeQuestion(q, idx));
    }
  } catch (proxyErr: any) {
    console.warn("Backend proxy also failed or timed out:", proxyErr.message);
    // Automatically report incident to admin portal and emails
    reportSystemIncident({
      service: 'Google Gemini AI',
      summary: 'Question Generation Failed',
      technicalDetails: proxyErr.message || String(proxyErr),
      context: `Topic: ${options.topic || 'General'}, Level: ${options.level || 3}`
    }).catch(() => {});
    throw proxyErr;
  }

  return [];
}
