import { useQuery } from '@tanstack/react-query';
import { aiStatusQuery, useCurrentWorkspaceId } from '@/api/queries.ts';

// Whether AI can be used in the current workspace, and why not. Every AI button and the ✦ panel
// read this; the server still decides on each call.
export const useAiStatus = () => useQuery(aiStatusQuery(useCurrentWorkspaceId()));
