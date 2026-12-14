export function photoSubmissionErrorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error &&
      typeof error.message === 'string' && error.message.trim()) {
    return error.message;
  }
  return 'Unable to submit the photos. Please try again.';
}
