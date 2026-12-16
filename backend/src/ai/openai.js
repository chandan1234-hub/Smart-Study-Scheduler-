import OpenAI from 'openai';
import { config } from '../config.js';

export function createOpenAIClient() {
  if (!config.OPENAI_API_KEY) {
    const error = new Error('OpenAI is not configured');
    error.code = 'AI_NOT_CONFIGURED';
    throw error;
  }

  return new OpenAI({ apiKey: config.OPENAI_API_KEY });
}
