/**
 * Smoke test for AuthScreen: renders without crash and shows sign-in form.
 */

import React from "react";
import renderer from "react-test-renderer";
import { AuthScreen } from "../../screens/auth";
import { renderWithProviders } from "../utils/renderWithProviders";

const mockUseAuth = jest.fn();

const mockAuthTranslations: Record<string, string> = {
  signIn: "Sign in",
  signUp: "Sign up",
  email: "Email",
  password: "Password",
  fillInAllFields: "Fill in all fields",
  invalidEmailOrPassword: "Invalid email or password",
  signInToYourAccount: "Sign in to your account",
  forgotPassword: "Forgot password?",
  dontHaveAccount: "Don't have an account?",
  createAccount: "Create account",
  checkYourEmail: "Check your email",
  accountCreatedVerifyEmail: "Verify your email",
  pleaseEnterEmailAddress: "Enter your email address",
  pleaseEnterValidEmail: "Enter a valid email address",
  passwordResetEmailSent: "Password reset email sent",
  passwordResetInstructions: "Check your email for instructions.",
  sendResetInstructions: "Send reset instructions",
  rememberYourPassword: "Remember your password?",
  useDifferentEmail: "Use a different email?",
  sendAgain: "Send again",
  welcome: "Welcome",
  accountCreatedSuccess: "Account created.",
  firstNameLabel: "First name",
  lastNameLabel: "Last name",
  usernameLabel: "Username",
  confirmPassword: "Confirm password",
  iAcceptThe: "I accept the ",
  alreadyHaveAccount: "Already have an account? ",
  goBackToSignIn: "Back to sign in",
  verifyEmailCheckInbox: "Check your inbox",
  emailAddressLabel: "Email address",
  acceptTermsRequired: "Accept terms",
  usernameMinLength: "Username too short",
  usernameInvalidCharacters: "Username has invalid characters",
  usernameCheckingAvailability: "Checking username availability...",
  usernameAvailable: "Username is available.",
  usernameUnavailable: "That username is already taken.",
  usernameAvailabilityCheckFailed:
    "Couldn't check username availability right now. Please try again.",
  accountExists: "Account exists",
  accountExistsUseDifferentEmail: "Use a different email",
  failedToCreateAccount: "Failed to create account",
};

jest.mock("../../hooks/useTranslation", () => ({
  useTranslation: () => ({
    translations: {
      auth: mockAuthTranslations,
      common: { error: "Error", cancel: "Cancel", back: "Back" },
      emailVerification: {
        screenTitle: "Verify your email",
        pleaseEnterEmailAddress: "Enter your email address",
        verificationEmailSent: "Verification email sent",
        failedToSendVerification: "Failed to send",
        resendVerificationEmail: "Resend",
      },
      settings: { account: "Account", termsOfUse: "Terms of use" },
    },
  }),
}));

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock("../../hooks/useNavigationBarHeight", () => ({
  useNavigationBarHeight: () => 0,
}));

jest.mock("../../hooks/useFadeNavigation", () => ({
  useFadeNavigation: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
  }),
}));

describe("AuthScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue({
      signIn: jest.fn().mockResolvedValue({ success: false }),
      signUp: jest.fn().mockResolvedValue({ success: false }),
      signOut: jest.fn(),
      resetPassword: jest.fn().mockResolvedValue({ error: null }),
      checkUsernameAvailability: jest.fn().mockResolvedValue({ available: true }),
      user: null,
      isEmailVerified: false,
      resendVerificationEmail: jest.fn().mockResolvedValue({ error: null }),
    });
  });

  it("renders without crashing", () => {
    const onClose = jest.fn();
    const onSignInSuccess = jest.fn();
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          React.createElement(AuthScreen, {
            onClose,
            onSignInSuccess,
          }),
        ),
      );
    });
    expect(instance).not.toBeNull();
  });

  it("renders sign-in form with key label", () => {
    const onClose = jest.fn();
    const onSignInSuccess = jest.fn();
    let instance: renderer.ReactTestRenderer | null = null;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          React.createElement(AuthScreen, {
            onClose,
            onSignInSuccess,
          }),
        ),
      );
    });
    const tree = instance!.toJSON();
    expect(tree).not.toBeNull();
    expect(JSON.stringify(tree)).toContain(mockAuthTranslations.signInToYourAccount);
  });

  it("disables create account and shows inline username warning until valid", async () => {
    jest.useFakeTimers();
    const signUpMock = jest.fn().mockResolvedValue({ success: true });
    const signInMock = jest.fn().mockResolvedValue({ success: false });
    const signOutMock = jest.fn();
    const resetPasswordMock = jest.fn().mockResolvedValue({ error: null });
    const resendVerificationEmailMock = jest
      .fn()
      .mockResolvedValue({ error: null });

    mockUseAuth.mockReturnValue({
      signIn: signInMock,
      signUp: signUpMock,
      signOut: signOutMock,
      resetPassword: resetPasswordMock,
      checkUsernameAvailability: jest.fn().mockResolvedValue({ available: true }),
      user: null,
      isEmailVerified: false,
      resendVerificationEmail: resendVerificationEmailMock,
    });

    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          React.createElement(AuthScreen, {
            onClose: jest.fn(),
            onSignInSuccess: jest.fn(),
          }),
        ),
      );
    });

    const root = instance!.root;
    const signUpSwitch = root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === mockAuthTranslations.signUp,
    )[0];
    renderer.act(() => signUpSwitch.props.onPress());

    const inputs = root.findAll(
      (node) =>
        node.type &&
        typeof node.type === "function" &&
        node.props &&
        typeof node.props.onChangeText === "function" &&
        typeof node.props.label === "string",
    );
    const byLabel = (label: string) =>
      inputs.find((input) => input.props.label === label);

    renderer.act(() => byLabel("First name")!.props.onChangeText("John"));
    renderer.act(() => byLabel("Last name")!.props.onChangeText("Doe"));
    renderer.act(() => byLabel("Username")!.props.onChangeText("john+doe"));
    renderer.act(() =>
      byLabel("Email")!.props.onChangeText("john@example.com"),
    );
    renderer.act(() =>
      byLabel("Password")!.props.onChangeText("abcdefghij"),
    );
    renderer.act(() =>
      byLabel("Confirm password")!.props.onChangeText("abcdefghij"),
    );

    const termsCheckbox = root.findAll(
      (node) =>
        node.props?.onPress &&
        typeof node.props?.status === "string" &&
        (node.props.status === "checked" || node.props.status === "unchecked"),
    )[0];
    renderer.act(() => termsCheckbox.props.onPress());

    const createAccountButton = root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === mockAuthTranslations.createAccount,
    )[0];
    expect(createAccountButton.props.disabled).toBe(true);
    expect(
      root.findAll(
        (node) =>
          node.props?.children === mockAuthTranslations.usernameInvalidCharacters,
      ).length,
    ).toBeGreaterThan(0);

    renderer.act(() => byLabel("Username")!.props.onChangeText("john-doe"));
    await renderer.act(async () => {
      jest.advanceTimersByTime(450);
      await Promise.resolve();
    });

    const updatedCreateAccountButton = root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === mockAuthTranslations.createAccount,
    )[0];
    expect(updatedCreateAccountButton.props.disabled).toBe(false);
    expect(
      root.findAll(
        (node) =>
          node.props?.children === mockAuthTranslations.usernameInvalidCharacters,
      ).length,
    );
    expect(signUpMock).not.toHaveBeenCalled();

    renderer.act(() => {
      instance!.unmount();
    });
    jest.useRealTimers();
  });

  it("shows taken state and keeps create account disabled", async () => {
    jest.useFakeTimers();
    const checkUsernameAvailabilityMock = jest
      .fn()
      .mockResolvedValue({ available: false });

    mockUseAuth.mockReturnValue({
      signIn: jest.fn().mockResolvedValue({ success: false }),
      signUp: jest.fn().mockResolvedValue({ success: false }),
      signOut: jest.fn(),
      resetPassword: jest.fn().mockResolvedValue({ error: null }),
      checkUsernameAvailability: checkUsernameAvailabilityMock,
      user: null,
      isEmailVerified: false,
      resendVerificationEmail: jest.fn().mockResolvedValue({ error: null }),
    });

    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          React.createElement(AuthScreen, {
            onClose: jest.fn(),
            onSignInSuccess: jest.fn(),
          }),
        ),
      );
    });

    const root = instance!.root;
    const signUpSwitch = root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === mockAuthTranslations.signUp,
    )[0];
    renderer.act(() => signUpSwitch.props.onPress());

    const inputs = root.findAll(
      (node) =>
        node.type &&
        typeof node.type === "function" &&
        node.props &&
        typeof node.props.onChangeText === "function" &&
        typeof node.props.label === "string",
    );
    const byLabel = (label: string) =>
      inputs.find((input) => input.props.label === label);

    renderer.act(() => byLabel("First name")!.props.onChangeText("John"));
    renderer.act(() => byLabel("Last name")!.props.onChangeText("Doe"));
    renderer.act(() => byLabel("Email")!.props.onChangeText("john@example.com"));
    renderer.act(() => byLabel("Password")!.props.onChangeText("abcdefghij"));
    renderer.act(() =>
      byLabel("Confirm password")!.props.onChangeText("abcdefghij"),
    );
    renderer.act(() => byLabel("Username")!.props.onChangeText("john-doe"));

    const termsCheckbox = root.findAll(
      (node) =>
        node.props?.onPress &&
        typeof node.props?.status === "string" &&
        (node.props.status === "checked" || node.props.status === "unchecked"),
    )[0];
    renderer.act(() => termsCheckbox.props.onPress());

    await renderer.act(async () => {
      jest.advanceTimersByTime(450);
      await Promise.resolve();
    });

    const createAccountButton = root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === mockAuthTranslations.createAccount,
    )[0];

    expect(checkUsernameAvailabilityMock).toHaveBeenCalledWith("john-doe");
    expect(createAccountButton.props.disabled).toBe(true);
    expect(
      root.findAll(
        (node) => node.props?.children === mockAuthTranslations.usernameUnavailable,
      ).length,
    ).toBeGreaterThan(0);

    renderer.act(() => {
      instance!.unmount();
    });
    jest.useRealTimers();
  });

  it("ignores stale availability response when username changes quickly", async () => {
    jest.useFakeTimers();
    const pending: ((value: { available: boolean }) => void)[] = [];
    const checkUsernameAvailabilityMock = jest.fn().mockImplementation(
      () =>
        new Promise<{ available: boolean }>((resolve) => {
          pending.push(resolve);
        }),
    );

    mockUseAuth.mockReturnValue({
      signIn: jest.fn().mockResolvedValue({ success: false }),
      signUp: jest.fn().mockResolvedValue({ success: false }),
      signOut: jest.fn(),
      resetPassword: jest.fn().mockResolvedValue({ error: null }),
      checkUsernameAvailability: checkUsernameAvailabilityMock,
      user: null,
      isEmailVerified: false,
      resendVerificationEmail: jest.fn().mockResolvedValue({ error: null }),
    });

    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          React.createElement(AuthScreen, {
            onClose: jest.fn(),
            onSignInSuccess: jest.fn(),
          }),
        ),
      );
    });

    const root = instance!.root;
    const signUpSwitch = root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === mockAuthTranslations.signUp,
    )[0];
    renderer.act(() => signUpSwitch.props.onPress());

    const inputs = root.findAll(
      (node) =>
        node.type &&
        typeof node.type === "function" &&
        node.props &&
        typeof node.props.onChangeText === "function" &&
        typeof node.props.label === "string",
    );
    const byLabel = (label: string) =>
      inputs.find((input) => input.props.label === label);

    renderer.act(() => byLabel("Username")!.props.onChangeText("john-doe"));
    await renderer.act(async () => {
      jest.advanceTimersByTime(450);
      await Promise.resolve();
    });

    renderer.act(() => byLabel("Username")!.props.onChangeText("john-doe-2"));
    await renderer.act(async () => {
      jest.advanceTimersByTime(450);
      await Promise.resolve();
    });

    expect(pending.length).toBe(2);

    await renderer.act(async () => {
      pending[1]({ available: true });
      await Promise.resolve();
    });
    await renderer.act(async () => {
      pending[0]({ available: false });
      await Promise.resolve();
    });

    expect(
      root.findAll(
        (node) => node.props?.children === mockAuthTranslations.usernameAvailable,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      root.findAll(
        (node) => node.props?.children === mockAuthTranslations.usernameUnavailable,
      ).length,
    ).toBe(0);

    renderer.act(() => {
      instance!.unmount();
    });
    jest.useRealTimers();
  });
});
