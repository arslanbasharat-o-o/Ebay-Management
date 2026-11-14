export const USER_ACCOUNT_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type UserAccountStatus = (typeof USER_ACCOUNT_STATUSES)[number];

export class InvalidUserAccountStatusTransitionError extends Error {
  readonly code = "INVALID_USER_ACCOUNT_STATUS_TRANSITION";
  readonly statusCode = 409;

  constructor(currentStatus: string, nextStatus: UserAccountStatus) {
    super(`Can't change a user from ${currentStatus} to ${nextStatus}.`);
    this.name = "InvalidUserAccountStatusTransitionError";
  }
}

export const VALID_USER_ACCOUNT_TRANSITIONS: Record<
  UserAccountStatus,
  readonly UserAccountStatus[]
> = {
  ACTIVE: ["INACTIVE"],
  INACTIVE: ["ACTIVE"],
};

export function canTransitionUserAccountStatus(
  currentStatus: string,
  nextStatus: UserAccountStatus
): boolean {
  if (!USER_ACCOUNT_STATUSES.includes(currentStatus as UserAccountStatus)) {
    return false;
  }
  return VALID_USER_ACCOUNT_TRANSITIONS[currentStatus as UserAccountStatus].includes(nextStatus);
}
