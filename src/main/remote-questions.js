function text(value, fallback = '') {
  const clean = String(value ?? '').trim();
  return clean || fallback;
}

export function normalizeRemoteQuestionRequest(request, { engineLabel = 'Agent' } = {}) {
  const questions = (Array.isArray(request?.input?.questions) ? request.input.questions : [])
    .slice(0, 3)
    .map((question, questionIndex) => ({
      question: text(question?.question, `Question ${questionIndex + 1}`),
      multiSelect: question?.multiSelect === true,
      options: (Array.isArray(question?.options) ? question.options : [])
        .slice(0, 3)
        .map((option, optionIndex) => ({
          label: text(option?.label, `Option ${optionIndex + 1}`),
          description: text(option?.description),
        })),
    }))
    .filter((question) => question.options.length >= 1);

  return {
    requestId: text(request?.requestId),
    projectId: text(request?.projectId),
    engineLabel: text(engineLabel, 'Agent'),
    questions,
  };
}

export function normalizeRemoteQuestionAnswers(questionRequest, answers) {
  const source = answers && typeof answers === 'object' && !Array.isArray(answers)
    ? answers
    : {};
  const normalized = {};
  for (const question of questionRequest?.questions || []) {
    normalized[question.question] = text(source[question.question]);
  }
  return normalized;
}
