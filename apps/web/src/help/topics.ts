// Where each "Learn more" link in the app points. The help validation test (Task 14) checks that
// every article and anchor here exists, so a renamed section fails a test, not a reader.
export const TOPICS: Record<string, { articleId: string; anchor?: string }> = {};

export const topicHref = (key: keyof typeof TOPICS): string => {
  const topic = TOPICS[key];
  if (!topic) return '/help';
  return `/help/${topic.articleId}${topic.anchor ? `#${topic.anchor}` : ''}`;
};
