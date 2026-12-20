import { describe, expect, it } from 'vitest';
import {
  normalizeRemoteQuestionAnswers,
  normalizeRemoteQuestionRequest,
} from './remote-questions.js';

describe('remote questions', () => {
  it('normalizes the same bounded questionnaire contract as Helmdeck', () => {
    const request = normalizeRemoteQuestionRequest({
      requestId: 'question-1',
      projectId: 'project-1',
      input: {
        questions: [
          {
            question: 'Pick one?',
            options: [
              { label: 'A', description: 'first' },
              { label: 'B' },
              { label: 'C' },
              { label: 'ignored' },
            ],
          },
        ],
      },
    }, { engineLabel: 'Codex' });

    expect(request).toMatchObject({
      requestId: 'question-1',
      projectId: 'project-1',
      engineLabel: 'Codex',
    });
    expect(request.questions[0].options).toHaveLength(3);
  });

  it('accepts answers only for questions in the pending request', () => {
    const request = normalizeRemoteQuestionRequest({
      requestId: 'question-1',
      projectId: 'project-1',
      input: {
        questions: [{ question: 'Pick one?', options: [{ label: 'A' }] }],
      },
    });

    expect(normalizeRemoteQuestionAnswers(request, {
      'Pick one?': 'A',
      injected: 'not forwarded',
    })).toEqual({ 'Pick one?': 'A' });
  });
});
