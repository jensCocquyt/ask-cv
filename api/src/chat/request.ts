import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { ChatConfig } from '../config';

const MAX_CONVERSATION = 1_000_000;

export interface ChatInput {
  message: string;
  conversation: number;
}

/** Earlier turns are never taken from the body: the server keeps them. A bad body is a 400 with the reason. */
export function readChatRequest(body: unknown, limits: ChatConfig['limits']): ChatInput {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  const parsed = requestSchema(limits.messageChars).safeParse(isObject ? body : {});
  if (!parsed.success) throw new HTTPException(400, { message: parsed.error.issues[0].message });

  return { message: parsed.data.message.trim(), conversation: parsed.data.conversation };
}

function requestSchema(maxChars: number) {
  const empty = '"message" must be a non-empty string.';
  const conversation = `"conversation" must be a whole number from 0 to ${MAX_CONVERSATION}.`;

  return z.object({
    message: z
      .string(empty)
      .refine((message) => message.trim(), empty)
      .max(maxChars, `"message" is longer than ${maxChars} characters.`),
    conversation: z
      .number(conversation)
      .int(conversation)
      .min(0, conversation)
      .max(MAX_CONVERSATION, conversation)
      .default(0),
  });
}
