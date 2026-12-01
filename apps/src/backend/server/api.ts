import type { RequestMessage, SupportRequest, Topic, Update } from '../../../../shared/api';
import { call } from './client';

// The server's /v1/ API for the app (students and guides). Staff use the website.

// `pinned`: this account's pinned conversations, newest pin first (older servers send none).
export type SupportOverview = { requests: SupportRequest[]; supervision_mode: 'all_requests' | 'reported_only'; pinned?: string[] };
// `my_report_open`: this person reported the conversation and staff have not handled it yet.
export type RequestDetail = { request: SupportRequest; messages: RequestMessage[]; thread_hidden: boolean; my_report_open?: boolean };

export const loadSupport = () => call<SupportOverview>('GET', '/v1/support');
export const loadRequest = (id: string, after = 0) => call<RequestDetail>('GET', `/v1/support/requests/${id}?after=${after}`);

export const submitRequest = (topic: Topic, language: string | null, question: string) =>
  call<{ request: SupportRequest }>('POST', '/v1/support/requests', { topic, language, question }).then((r) => r.request);
export const sendMessage = (id: string, body: string) =>
  call<{ message: RequestMessage }>('POST', `/v1/support/requests/${id}/messages`, { body }).then((r) => r.message);
export const withdrawRequest = (id: string) => call('POST', `/v1/support/requests/${id}/withdraw`);
export const declineRequest = (id: string, reason: string | null) => call('POST', `/v1/support/requests/${id}/decline`, { reason });
export const markDone = (id: string, note: string | null) => call('POST', `/v1/support/requests/${id}/done`, { note });
export const reportRequest = (id: string, reason: string) => call('POST', `/v1/support/requests/${id}/report`, { reason });
/** The student or the assigned guide ends the conversation (it goes to staff follow-up). */
export const endConversation = (id: string, reason: string | null) => call('POST', `/v1/support/requests/${id}/end`, { reason });
/** Pin or unpin; returns this account's pins. */
export const setPinned = (id: string, pinned: boolean) =>
  call<{ pinned: string[] }>('POST', `/v1/support/requests/${id}/pin`, { pinned }).then((r) => r.pinned);

export const loadUpdates = () => call<{ updates: Update[] }>('GET', '/v1/updates').then((r) => r.updates);
