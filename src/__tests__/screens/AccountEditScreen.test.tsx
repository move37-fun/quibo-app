import React from "react";
import renderer from "react-test-renderer";
import { AccountEditScreen } from "../../screens/account_edit";
import { renderWithProviders } from "../utils/renderWithProviders";

const mockUseAuth = jest.fn();

const accountScreenTranslations = {
  editProfile: "Edit Profile",
  firstName: "First Name *",
  lastName: "Last Name *",
  displayName: "Display Name *",
  username: "Username *",
  email: "Email *",
  description: "Description",
  saveChanges: "Save Changes",
  usernameMinLength: "Username must be at least 3 characters",
  usernameInvalidCharacters:
    "Username can only contain lowercase letters, numbers, underscores, dots, and hyphens.",
  usernameTaken: "That username is already taken. Try another one.",
} as const;

const authTranslations = {
  usernameCheckingAvailability: "Checking username availability...",
  usernameUnavailable: "That username is already taken.",
  usernameAvailable: "Username is available.",
  usernameAvailabilityCheckFailed:
    "Couldn't check username availability right now. Please try again.",
} as const;

jest.mock("../../hooks/useTranslation", () => ({
  useTranslation: () => ({
    translations: {
      accountScreen: accountScreenTranslations,
      auth: authTranslations,
      common: {
        back: "Back",
        error: "Error",
        cancel: "Cancel",
      },
    },
  }),
}));

jest.mock("../../contexts/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock("../../hooks/useNavigationBarHeight", () => ({
  useNavigationBarHeight: () => 0,
}));

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: jest
    .fn()
    .mockResolvedValue({ status: "granted" }),
  launchImageLibraryAsync: jest.fn().mockResolvedValue({ canceled: true }),
}));

jest.mock("../../lib/storage", () => ({
  uploadImage: jest.fn(),
  deleteImage: jest.fn(),
  resolveProfilePictureDisplayUri: (s: string | null) => s,
  normalizeProfilePictureForDatabase: (s: string) => s,
  extractUserAvatarsObjectKey: () => null,
}));

jest.mock("react-native-reanimated", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactMock = require("react");
  const createChainedAnimation = () => {
    const chain = {
      duration: () => chain,
      easing: () => chain,
      delay: () => chain,
    };
    return chain;
  };
  return {
    __esModule: true,
    default: {
      View: (props: any) =>
        ReactMock.createElement("AnimatedView", props, props.children),
      createAnimatedComponent: (Component: any) => Component,
    },
    View: (props: any) =>
      ReactMock.createElement("AnimatedView", props, props.children),
    Easing: {
      bezier: () => () => {},
    },
    FadeInDown: createChainedAnimation(),
    FadeIn: createChainedAnimation(),
  };
});

describe("AccountEditScreen username safeguards", () => {
  const checkUsernameAvailabilityMock = jest.fn();

  function setupAuthMock() {
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        firstName: "John",
        lastName: "Doe",
        displayName: "John Doe",
        username: "john-doe",
        email: "john@example.com",
        description: "",
        profilePicture: "",
      },
      updateProfile: jest.fn().mockResolvedValue({ success: true }),
      checkUsernameAvailability: checkUsernameAvailabilityMock,
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    setupAuthMock();
  });

  function getSaveButton(root: renderer.ReactTestInstance) {
    return root.findAll(
      (node) =>
        node.props?.onPress &&
        node.props?.children === accountScreenTranslations.saveChanges,
    )[0];
  }

  function getUsernameInput(root: renderer.ReactTestInstance) {
    return root.findAll(
      (node) =>
        typeof node.props?.onChangeText === "function" &&
        node.props?.label === accountScreenTranslations.username,
    )[0];
  }

  it("keeps Save Changes disabled for invalid username characters", () => {
    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          <AccountEditScreen onBack={jest.fn()} />,
        ),
      );
    });

    const root = instance!.root;
    const usernameInput = getUsernameInput(root);
    renderer.act(() => usernameInput.props.onChangeText("john+doe"));

    const saveButton = getSaveButton(root);
    expect(saveButton.props.disabled).toBe(true);
  });

  it("keeps Save Changes disabled when changed username is taken", async () => {
    jest.useFakeTimers();
    checkUsernameAvailabilityMock.mockResolvedValue({ available: false });
    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          <AccountEditScreen onBack={jest.fn()} />,
        ),
      );
    });

    const root = instance!.root;
    renderer.act(() => getUsernameInput(root).props.onChangeText("jane-doe"));
    await renderer.act(async () => {
      jest.advanceTimersByTime(450);
      await Promise.resolve();
    });

    const saveButton = getSaveButton(root);
    expect(saveButton.props.disabled).toBe(true);
    expect(checkUsernameAvailabilityMock).toHaveBeenCalledWith("jane-doe");

    renderer.act(() => {
      instance!.unmount();
    });
    jest.useRealTimers();
  });

  it("keeps Save Changes enabled when username is unchanged", () => {
    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          <AccountEditScreen onBack={jest.fn()} />,
        ),
      );
    });

    const root = instance!.root;
    const saveButton = getSaveButton(root);
    expect(saveButton.props.disabled).toBe(false);
    expect(checkUsernameAvailabilityMock).not.toHaveBeenCalled();
  });

  it("enables Save Changes when changed username is valid and available", async () => {
    jest.useFakeTimers();
    checkUsernameAvailabilityMock.mockResolvedValue({ available: true });
    let instance: renderer.ReactTestRenderer;
    renderer.act(() => {
      instance = renderer.create(
        renderWithProviders(
          <AccountEditScreen onBack={jest.fn()} />,
        ),
      );
    });

    const root = instance!.root;
    renderer.act(() => getUsernameInput(root).props.onChangeText("jane-doe"));
    await renderer.act(async () => {
      jest.advanceTimersByTime(450);
      await Promise.resolve();
    });

    const saveButton = getSaveButton(root);
    expect(saveButton.props.disabled).toBe(false);
    expect(checkUsernameAvailabilityMock).toHaveBeenCalledWith("jane-doe");

    renderer.act(() => {
      instance!.unmount();
    });
    jest.useRealTimers();
  });
});
