export const GOOGLE_ACCOUNT = Symbol('GOOGLE_ACCOUNT');

/** The OAuth client the user made in their own Google Cloud project. */
export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export interface ConnectedAccount {
  refreshToken: string;
  channelTitle: string;
}

export interface GoogleAccount {
  /**
   * Starts a sign-in and returns the Google page to open. `storeAccount` is called once, when the
   * user agreed; it throws an AppError when the account can no longer be stored.
   */
  startSignIn(
    client: GoogleClient,
    storeAccount: (account: ConnectedAccount) => void,
  ): Promise<string>;
}
