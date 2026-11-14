import { APIRequestContext, APIResponse } from "@playwright/test";
import { TEST_USERS, TestUser, loginViaApi } from "./auth.fixture";

export class ApiHelper {
  private request: APIRequestContext;
  private sessionCookies: Map<string, string> = new Map();

  constructor(request: APIRequestContext) {
    this.request = request;
  }

  /**
   * Retrieves an authenticated cookie header for a specific test user persona.
   */
  async getAuthCookie(user: TestUser): Promise<string> {
    if (this.sessionCookies.has(user.email)) {
      return this.sessionCookies.get(user.email)!;
    }
    const { sessionCookie } = await loginViaApi(this.request, user);
    this.sessionCookies.set(user.email, sessionCookie);
    return sessionCookie;
  }

  /**
   * Makes an authenticated GET request as a specific role user.
   */
  async getAs(user: TestUser, endpoint: string): Promise<APIResponse> {
    const cookie = await this.getAuthCookie(user);
    return this.request.get(endpoint, {
      headers: {
        cookie,
        accept: "application/json",
      },
    });
  }

  /**
   * Makes an authenticated POST request as a specific role user.
   */
  async postAs(user: TestUser, endpoint: string, data?: unknown): Promise<APIResponse> {
    const cookie = await this.getAuthCookie(user);
    return this.request.post(endpoint, {
      data,
      headers: {
        cookie,
        "content-type": "application/json",
        accept: "application/json",
      },
    });
  }

  /**
   * Makes an authenticated PUT request as a specific role user.
   */
  async putAs(user: TestUser, endpoint: string, data?: unknown): Promise<APIResponse> {
    const cookie = await this.getAuthCookie(user);
    return this.request.put(endpoint, {
      data,
      headers: {
        cookie,
        "content-type": "application/json",
        accept: "application/json",
      },
    });
  }

  /**
   * Makes an authenticated PATCH request as a specific role user.
   */
  async patchAs(user: TestUser, endpoint: string, data?: unknown): Promise<APIResponse> {
    const cookie = await this.getAuthCookie(user);
    return this.request.patch(endpoint, {
      data,
      headers: {
        cookie,
        "content-type": "application/json",
        accept: "application/json",
      },
    });
  }

  /**
   * Makes an authenticated DELETE request as a specific role user.
   */
  async deleteAs(user: TestUser, endpoint: string): Promise<APIResponse> {
    const cookie = await this.getAuthCookie(user);
    return this.request.delete(endpoint, {
      headers: {
        cookie,
        accept: "application/json",
      },
    });
  }

  /**
   * Makes an unauthenticated GET request.
   */
  async getAnon(endpoint: string): Promise<APIResponse> {
    return this.request.get(endpoint, {
      headers: {
        accept: "application/json",
      },
    });
  }

  /**
   * Makes an unauthenticated POST request.
   */
  async postAnon(endpoint: string, data?: unknown): Promise<APIResponse> {
    return this.request.post(endpoint, {
      data,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
    });
  }
}
