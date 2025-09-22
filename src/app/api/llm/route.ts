import { NextResponse } from "next/server";
import { llmService } from "@/lib/llmService";

export async function GET() {
  try {
    const providers = llmService.getAvailableProviders();
    const hasAnyProvider = providers.some(p => p.available);
    const defaultProvider = process.env.DEFAULT_LLM_PROVIDER || 'openai';
    const defaultModel = process.env.DEFAULT_LLM_MODEL || 'gpt-4o-mini';

    return NextResponse.json({
      providers,
      hasAnyProvider,
      defaultProvider,
      defaultModel,
    });
  } catch (error) {
    console.error('Error fetching LLM status:', error);
    return NextResponse.json(
      { error: "Failed to fetch LLM status", detail: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}