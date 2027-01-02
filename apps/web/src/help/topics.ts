// Where each "Learn more" link in the app points. The help validation test (Task 14) checks that
// every article and anchor here exists, so a renamed section fails a test, not a reader.
export const TOPICS = {
  cron: { articleId: 'schedules', anchor: 'choose-when-it-runs' },
  secrets: { articleId: 'environments-and-secrets', anchor: 'secrets' },
  aiData: { articleId: 'ai-features', anchor: 'what-is-sent' },
} satisfies Record<string, { articleId: string; anchor?: string }>;

export type Topic = keyof typeof TOPICS;

export const topicHref = (key: Topic): string => {
  const topic: { articleId: string; anchor?: string } = TOPICS[key];
  return `/help/${topic.articleId}${topic.anchor ? `#${topic.anchor}` : ''}`;
};
