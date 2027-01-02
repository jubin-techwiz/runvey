import { Link } from '@tanstack/react-router';
import { TOPICS, type Topic } from './topics.ts';

// A "Learn more" link to the help section for a field or notice. `about` completes the link's
// name for screen readers ("Learn more about secrets"), since several can share a page.
export function LearnMore({ topic, about }: { topic: Topic; about: string }) {
  const { articleId, anchor }: { articleId: string; anchor?: string } = TOPICS[topic];
  return (
    <Link
      to="/help/$articleId"
      params={{ articleId }}
      {...(anchor ? { hash: anchor } : {})}
      className="font-medium text-primary underline"
    >
      Learn more <span className="sr-only">about {about}</span>
    </Link>
  );
}
