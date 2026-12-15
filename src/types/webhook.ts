export interface ChatInLoveWebhookPayload {
  updateId: string;
  message: {
    messageId: string;
    chatId: string;
    conversationId?: string;
    conversationType?: 'PRIVATE' | 'GROUP' | string;
    sender: {
      id: string;
      name: string;
      plan?: string;
      role?: string | null;
      isBot?: boolean;
    };
    text?: string | null;
    messageType?: string;
    fileUrl?: string | null;
    fileName?: string | null;
    mimeType?: string | null;
    fileSize?: number | null;
    replyToMessageId?: string | null;
    replyToSenderId?: string | null;
    callbackData?: string | null;
    sentAt?: string;
  };
}

export interface ContextMessage {
  messageId: string;
  senderId: string;
  senderName: string;
  isBot: boolean;
  content: string;
  sentAt: Date;
}

export interface ConversationSettings {
  conversationId: string;
  conversationType: 'PRIVATE' | 'GROUP';
  enabled: boolean;
  adaptiveMode: boolean;
  lastBotReplyAt: Date | null;
}

export type AiDecisionType =
  | 'RESPOND'
  | 'USE_SKILL'
  | 'ASK_CLARIFICATION'
  | 'STAY_SILENT'
  | 'REQUEST_APPROVAL';
