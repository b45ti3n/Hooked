import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database, loginCodes } from '@app/database';
import { eq } from 'drizzle-orm';
import type { Client } from './refresh-tokens.repository.js';

export interface LoginCode {
  userId: string;
  client: Client;
  expiresAt: Date;
}

/** The one-time codes an OIDC sign-in gives the client, to swap for tokens. */
@Injectable()
export class LoginCodesRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async create(code: LoginCode & { codeHash: string }): Promise<void> {
    await this.db.insert(loginCodes).values(code);
  }

  /**
   * Finds the code and deletes it in the same query, so it works only once. Returns
   * undefined when no code has this hash. The caller checks the expiry.
   */
  async consume(codeHash: string): Promise<LoginCode | undefined> {
    const [code] = await this.db
      .delete(loginCodes)
      .where(eq(loginCodes.codeHash, codeHash))
      .returning();
    return code && { ...code, client: code.client as Client };
  }
}
