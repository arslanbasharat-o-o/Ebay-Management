// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import LoginPage from "@/app/(auth)/login/page";
import TwoFactorEnrollPage from "@/app/(auth)/2fa/enroll/page";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
}));

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: {
    signIn: {
      email: vi.fn(),
      passkey: vi.fn(),
    },
    twoFactor: {
      enable: vi.fn(),
      verifyTotp: vi.fn(),
    },
  },
}));

describe("Login Page UI", () => {
  it("renders a clean 'Sign in' heading without duplicate branding or subtitles", () => {
    render(<LoginPage />);

    // Heading must be clean and not duplicate the top logo brand
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Sign in");
    expect(heading.textContent).not.toContain("eBay Management");

    // Strictly no AI boilerplate subtitles per AGENTS.md
    expect(screen.queryByText(/Multi-account returns and warehouse operations/i)).toBeNull();
  });

  it("renders password field with visibility toggle eye button", () => {
    render(<LoginPage />);

    const passwordInput = screen.getByLabelText(/^Password$/i) as HTMLInputElement;
    expect(passwordInput).toBeDefined();
    expect(passwordInput.type).toBe("password");

    // The eye toggle button
    const toggleButton = screen.getByRole("button", { name: /Show password/i });
    expect(toggleButton).toBeDefined();

    // Click to show password
    fireEvent.click(toggleButton);
    expect(passwordInput.type).toBe("text");
    expect(screen.getByRole("button", { name: /Hide password/i })).toBeDefined();

    // Click to hide password again
    fireEvent.click(screen.getByRole("button", { name: /Hide password/i }));
    expect(passwordInput.type).toBe("password");
    expect(screen.getByRole("button", { name: /Show password/i })).toBeDefined();
  });

  it("has work email input and sign in submit button", () => {
    render(<LoginPage />);

    expect(screen.getByLabelText(/Work email/i)).toBeDefined();
    expect(screen.getByRole("button", { name: /^Sign in$/i })).toBeDefined();
  });

  it("redirects directly to dashboard '/' upon sign-in when 2FA is unenrolled", async () => {
    const { authClient } = await import("@/lib/auth/auth-client");
    (authClient.signIn.email as any).mockResolvedValueOnce({
      data: {
        user: { id: "user-1", email: "user@example.com", twoFactorEnabled: false },
      },
    });

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "user@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "Secret123!" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/");
      expect(mockPush).not.toHaveBeenCalledWith("/2fa/enroll");
    });
  });

  it("renders a passkey sign-in button and navigates home on passkey sign-in", async () => {
    const { authClient } = await import("@/lib/auth/auth-client");
    vi.stubGlobal("PublicKeyCredential", class {});
    (authClient.signIn.passkey as any).mockResolvedValueOnce({
      data: {
        user: { id: "user-1", email: "user@example.com" },
        session: { id: "sess-1" },
      },
      error: null,
    });

    render(<LoginPage />);

    const passkeyButton = screen.getByRole("button", { name: /Sign in with passkey/i });
    expect(passkeyButton).toBeDefined();
    fireEvent.click(passkeyButton);

    await waitFor(() => {
      expect(authClient.signIn.passkey).toHaveBeenCalled();
      expect(mockPush).toHaveBeenCalledWith("/");
    });
    vi.unstubAllGlobals();
  });
});

describe("Two-Factor Setup Page UI", () => {
  it("renders clean 'Set up two-step sign-in' heading without subtitles or icon tile", () => {
    render(<TwoFactorEnrollPage />);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Set up two-step sign-in");

    // Strictly no AI helper subtitles
    expect(screen.queryByText(/Enter your password, then scan the QR code/i)).toBeNull();
  });

  it("renders password field with lock icon and visibility toggle eye button", () => {
    render(<TwoFactorEnrollPage />);

    const passwordInput = screen.getByLabelText(/^Password$/i) as HTMLInputElement;
    expect(passwordInput).toBeDefined();
    expect(passwordInput.type).toBe("password");

    const toggleButton = screen.getByRole("button", { name: /Show password/i });
    expect(toggleButton).toBeDefined();

    // Click to show password
    fireEvent.click(toggleButton);
    expect(passwordInput.type).toBe("text");
    expect(screen.getByRole("button", { name: /Hide password/i })).toBeDefined();

    // Click to hide password
    fireEvent.click(screen.getByRole("button", { name: /Hide password/i }));
    expect(passwordInput.type).toBe("password");
    expect(screen.getByRole("button", { name: /Show password/i })).toBeDefined();
  });

  it("renders enabled Continue button and 'Skip for now' button", () => {
    mockPush.mockClear();
    render(<TwoFactorEnrollPage />);

    const continueButton = screen.getByRole("button", { name: /^Continue$/i }) as HTMLButtonElement;
    expect(continueButton).toBeDefined();
    expect(continueButton.disabled).toBe(false);

    const skipButton = screen.getByRole("button", { name: /Skip for now/i });
    expect(skipButton).toBeDefined();

    fireEvent.click(skipButton);
    expect(mockPush).toHaveBeenCalledWith("/");
  });
});
