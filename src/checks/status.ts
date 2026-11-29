export type CheckVerdict = 'passed' | 'failed';

export type CheckOutcomeStatus = CheckVerdict | 'unknown';

export type ShellResultOutcome = CheckVerdict | 'pending';
