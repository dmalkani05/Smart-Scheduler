import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";

export type LLMProvider = 'openai' | 'anthropic';

export interface LLMConfig {
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens: number;
}

export interface LLMResponse {
  content: string;
  provider: LLMProvider;
  model: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export class LLMService {
  private openaiClient: OpenAI | null = null;
  private anthropicClient: Anthropic | null = null;
  private defaultConfig: LLMConfig;

  constructor() {
    // Initialize OpenAI client only if API key is available
    if (process.env.OPENAI_API_KEY) {
      this.openaiClient = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
      });
    } else {
      console.warn('⚠️ OpenAI API key not found.');
    }

    // Initialize Anthropic client only if API key is available
    if (process.env.ANTHROPIC_API_KEY) {
      this.anthropicClient = new Anthropic({
        apiKey: process.env.ANTHROPIC_API_KEY,
      });
    } else {
      console.warn('⚠️ Anthropic API key not found.');
    }

    // Default configuration - prefer Anthropic if available
    const defaultProvider = process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'openai';
    const defaultModel = defaultProvider === 'anthropic' ? 'claude-3-haiku-20240307' : 'gpt-4o-mini';

    this.defaultConfig = {
      provider: (process.env.DEFAULT_LLM_PROVIDER as LLMProvider) || defaultProvider,
      model: process.env.DEFAULT_LLM_MODEL || defaultModel,
      temperature: 0.7,
      maxTokens: 300,
    };
  }

  async generateResponse(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    config?: Partial<LLMConfig>
  ): Promise<LLMResponse> {
    const finalConfig = { ...this.defaultConfig, ...config };

    try {
      if (finalConfig.provider === 'anthropic' && this.anthropicClient) {
        return await this.generateAnthropicResponse(messages, finalConfig);
      } else if (finalConfig.provider === 'openai' && this.openaiClient) {
        return await this.generateOpenAIResponse(messages, finalConfig);
      } else {
        // Fallback based on available clients
        if (this.anthropicClient) {
          return await this.generateAnthropicResponse(messages, {
            ...finalConfig,
            provider: 'anthropic',
            model: 'claude-3-haiku-20240307'
          });
        } else if (this.openaiClient) {
          return await this.generateOpenAIResponse(messages, {
            ...finalConfig,
            provider: 'openai',
            model: 'gpt-4o-mini'
          });
        } else {
          throw new Error('No LLM providers available');
        }
      }
    } catch (error: any) {
      console.error(`LLM error:`, error);

      // Handle quota exceeded or API key issues gracefully
      if (error?.status === 429 || error?.code === 'insufficient_quota') {
        console.warn('⚠️ API quota exceeded. Using mock response.');
        return this.generateMockResponse(messages);
      }

      throw error;
    }
  }

  private async generateAnthropicResponse(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    config: LLMConfig
  ): Promise<LLMResponse> {
    if (!this.anthropicClient || !process.env.ANTHROPIC_API_KEY) {
      throw new Error('Anthropic API key not provided');
    }

    // Convert messages format for Anthropic
    const systemMessage = messages.find(m => m.role === 'system')?.content || '';
    const conversationMessages = messages
      .filter(m => m.role !== 'system')
      .map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content
      }));

    const response = await this.anthropicClient.messages.create({
      model: config.model,
      max_tokens: config.maxTokens,
      temperature: config.temperature,
      system: systemMessage,
      messages: conversationMessages,
    });

    const content = response.content[0]?.type === 'text' ? response.content[0].text : '';

    return {
      content: content.trim(),
      provider: 'anthropic',
      model: config.model,
      usage: response.usage ? {
        promptTokens: response.usage.input_tokens,
        completionTokens: response.usage.output_tokens,
        totalTokens: response.usage.input_tokens + response.usage.output_tokens
      } : undefined
    };
  }

  private async generateOpenAIResponse(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    config: LLMConfig
  ): Promise<LLMResponse> {
    if (!this.openaiClient || !process.env.OPENAI_API_KEY) {
      throw new Error('OpenAI API key not provided');
    }

    const response = await this.openaiClient.chat.completions.create({
      model: config.model,
      messages: messages as any,
      temperature: config.temperature,
      max_tokens: config.maxTokens,
    });

    return {
      content: response.choices[0]?.message?.content?.trim() || '',
      provider: 'openai',
      model: config.model,
      usage: response.usage ? {
        promptTokens: response.usage.prompt_tokens,
        completionTokens: response.usage.completion_tokens,
        totalTokens: response.usage.total_tokens
      } : undefined
    };
  }

  private generateMockResponse(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  ): LLMResponse {
    const lastUserMessage = messages.filter(m => m.role === 'user').pop()?.content || '';

    // Simple mock responses based on common patterns
    let mockContent = "I understand you'd like help with scheduling. However, I'm currently running in demo mode without access to AI services. Please configure your API keys to enable full functionality.";

    if (lastUserMessage.toLowerCase().includes('schedule') || lastUserMessage.toLowerCase().includes('meeting')) {
      mockContent = "I'd be happy to help you schedule that meeting. However, I'm currently in demo mode. Please configure your OpenAI API key to enable AI-powered scheduling assistance.";
    } else if (lastUserMessage.toLowerCase().includes('calendar') || lastUserMessage.toLowerCase().includes('availability')) {
      mockContent = "I can help you check your calendar availability. However, I'm currently in demo mode. Please configure your API keys to enable full calendar integration.";
    }

    return {
      content: mockContent,
      provider: 'openai',
      model: 'demo-mode',
      usage: {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0
      }
    };
  }

  getAvailableProviders(): { provider: LLMProvider, available: boolean, defaultModel: string }[] {
    return [
      { provider: 'openai', available: !!process.env.OPENAI_API_KEY, defaultModel: 'gpt-4o-mini' },
      { provider: 'anthropic', available: !!process.env.ANTHROPIC_API_KEY, defaultModel: 'claude-3-haiku-20240307' },
    ];
  }
}

export const llmService = new LLMService();