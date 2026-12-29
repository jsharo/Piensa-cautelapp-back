export const PASSWORD_RESET_SENDER = Symbol('PASSWORD_RESET_SENDER');

export interface PasswordResetSender {
  canSend(): boolean;
  sendPasswordResetCode(phone: string, code: string, userName?: string): Promise<boolean>;
}
