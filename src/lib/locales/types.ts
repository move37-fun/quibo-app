/**
 * Translation keys type definition
 *
 * This file defines the structure of all translation keys used in the application.
 */

/** Single help article: title, short description (list/SEO), optional step-by-step guide. */
export type HelpArticleItem = {
  title: string;
  description: string;
  /** Optional ordered steps shown in the article view. */
  steps?: string[];
};

export type TranslationKeys = {
  // Common
  common: {
    save: string;
    cancel: string;
    delete: string;
    edit: string;
    back: string;
    close: string;
    done: string;
    loading: string;
    error: string;
    success: string;
    confirm: string;
    of: string;
    optional: string;
    unexpectedError: string;
    failedToLoadGuides: string;
    listView: string;
    gridView: string;
    switchToListView: string;
    switchToGridView: string;
    /** Label for swipe-to-delete on a recent search location (e.g. "Remove from history"). */
    removeFromHistory: string;
    /** App name for a11y and branding. */
    appName: string;
    /** "Search" for a11y on search icon/button. */
    search: string;
    /** Default search input placeholder when none passed. */
    searchPlaceholder: string;
    /** Title when location/address search returns no results. */
    noResultsFound: string;
    /** Close photo viewer a11y. */
    closePhotoViewer: string;
    /** Maintenance a11y. */
    maintenance: string;
    /** Phone mockup a11y. */
    phoneMockup: string;
    /** Contact link a11y: "Email us at {email}". */
    emailUsAt: string;
    /** Open main menu a11y. */
    openMainMenu: string;
    /** Hint/tooltip dismiss button (e.g. "Got it"). */
    gotIt: string;
    /** Button to go to home screen (e.g. share token error page). */
    goToHome: string;
    /** Retry action label (e.g. error states, refresh). */
    retry: string;
    /** Location search: empty state when no recent places. */
    noRecentPlacesYet: string;
    /** Location search: hint to type min characters. */
    typeMinCharsToSearch: string;
    /** Location search: section title for recent places. */
    recentPlaces: string;
    /** Location search: hint when no results (e.g. try different search term). */
    tryDifferentSearchTerm: string;
    /** Location search: title shown when Nominatim returns 429 (rate limited). */
    searchRateLimitedTitle: string;
    /** Location search: note shown when Nominatim returns 429 (rate limited). */
    searchRateLimitedNote: string;
    /** Generic remove action for swipe-to-delete when no context-specific label is provided. */
    remove: string;
    /** Error fallback screen title when app crashes. */
    errorFallbackTitle: string;
    /** Error fallback screen message when app crashes. */
    errorFallbackMessage: string;
    /** Error fallback screen: reload app button. */
    reloadApp: string;
    /** Error fallback screen: try again button. */
    tryAgain: string;
    /** Generic accessibility label for actions menu/buttons. */
    actions: string;
    /** Map callout helper text for opening place/stop details. */
    tapToViewDetails: string;
    /** Generic landing/home label. */
    home: string;
    /** Generic about label. */
    about: string;
    /** Generic help label. */
    help: string;
    /** Generic community label. */
    community: string;
    /** Generic contact label. */
    contact: string;
    /** Landing footer: company column title. */
    company: string;
    /** Landing footer: help center column title. */
    helpCenter: string;
    /** Landing footer: legal column title. */
    legal: string;
    /** Landing footer: download column title. */
    download: string;
    /** Landing/footer: press kit label. */
    pressKit: string;
    /** Landing/footer: changelog label. */
    changelog: string;
    /** Landing/footer: privacy policy label. */
    privacyPolicy: string;
    /** Landing/footer: terms and conditions label. */
    termsAndConditions: string;
    /** Store label. */
    appStore: string;
    /** Store label. */
    playStore: string;
    /** Landing: Play Store not available yet (short line under disabled CTA). */
    playStoreComingSoon: string;
    /** Landing footer tagline. */
    footerTagline: string;
    /** Footer copyright string without year prefix. */
    allRightsReserved: string;
    /** Theme dropdown accessibility label with current value placeholder. */
    themeWithValue: string;
    /** Maintenance page short description. */
    maintenanceDescription: string;
    /** Maintenance page CTA back to homepage. */
    backToHomepage: string;
    /** Generic contact-us accessibility text. */
    contactUs: string;
  };

  /** Walking time labels for formatWalkingTimeMinutes. Placeholders: {count}, {hours}, {minutes}. */
  duration: {
    under1Min: string;
    oneMin: string;
    minutes: string;
    hoursOnly: string;
    hoursAndMinutes: string;
  };

  // Navigation
  navigation: {
    home: string;
    profile: string;
  };

  // Guide Detail Screen
  guideDetail: {
    editGuide: string;
    manageStops: string;
    manageTranslations: string;
    publishGuide: string;
    unpublishGuide: string;
    makePublic: string;
    makePrivate: string;
    makePublicConfirm: string;
    makePublicMessage: string;
    makePublicPublishFirstTitle: string;
    makePublicPublishFirstMessage: string;
    deleteGuide: string;
    about: string;
    stopsSectionTitle: string;
    routeMap: string;
    mapFullScreen: string;
    closeFullScreenMap: string;
    show: string;
    hide: string;
    comments: string;
    ratings: string;
    ratingsSectionTitle: string;
    addRating: string;
    noRatings: string;
    noReviewsYet: string;
    beFirstToReview: string;
    noStopsYet: string;
    noStopsYetMessage: string;
    noStopsYetAddHint: string;
    stops: string;
    stop: string;
    stopPositionOfTotal: string;
    stopPosition: string;
    guideDetails: string;
    loadingGuide: string;
    ratingsAndReviews: string;
    ratingsModalTitle: string;
    editRating: string;
    rate: string;
    review: string;
    reviews: string;
    viewAllRatings: string;
    like: string;
    likes: string;
    likeGuide: string;
    unlikeGuide: string;
    save: string;
    saves: string;
    saveGuide: string;
    unsaveGuide: string;
    shareGuide: string;
    unpublishConfirm: string;
    publishConfirm: string;
    unpublishMessage: string;
    publishMessage: string;
    deleteConfirm: string;
    deleteMessage: string;
    guideNowPublic: string;
    guideNowPrivate: string;
    guidePublishedSuccess: string;
    guideUnpublishedSuccess: string;
    guideDeletedSuccess: string;
    viewDetailsFor: string;
    /** Guide map stop-sheet secondary CTA label. */
    viewDetails: string;
    guideDetailsTitle: string;
    failedToLoadGuide: string;
    failedToLoadGuideDetails: string;
    failedToUpdateGuideVisibility: string;
    failedToUpdateGuideStatus: string;
    download: string;
    offlineDownloadComingSoon: string;
    deleteOfflineGuide: string;
    deleteOfflineGuideMessage: string;
    offlineGuideDeleted: string;
    guideDownloadedSuccess: string;
    failedToDownloadGuide: string;
    failedToDeleteOfflineGuide: string;
    /** Bottom docked toolbar: short CTA to open navigation (vs full place.startNavigation). */
    startNavigation: string;
    guideCountOne: string;
    guideCountOther: string;
    statusDraft: string;
    statusPublished: string;
    /** Guide options menu a11y. */
    guideOptions: string;
    guideCreator: string;
  };

  // Guide Creation/Edit
  guideCreation: {
    title: string;
    description: string;
    contentLanguage: string;
    contentLanguageDescription: string;
    visibility: string;
    public: string;
    private: string;
    publicDescription: string;
    privateDescription: string;
    createGuide: string;
    updateGuide: string;
    titleRequired: string;
    editGuide: string;
    loadingGuide: string;
    guideInformation: string;
    updateGuideInfo: string;
    createGuideInfo: string;
    guideTitle: string;
    guideTitlePlaceholder: string;
    descriptionPlaceholder: string;
    estimatedDuration: string;
    durationPlaceholder: string;
    durationOptionalDescription: string;
    categories: string;
    categoriesDescription: string;
    coverPhoto: string;
    removePhoto: string;
    addCoverPhoto: string;
    coverPhotoInfo: string;
    nextSteps: string;
    afterCreating: string;
    addStops: string;
    uploadPhotos: string;
    editDetails: string;
    manageStops: string;
    manageStopsDescription: string;
    saveChanges: string;
    createAndAddStops: string;
    saveDraftAndAddStops: string;
    saveAsDraft: string;
    permissionRequired: string;
    grantPermission: string;
    failedToPickImage: string;
    validationError: string;
    enterTitle: string;
    selectCategory: string;
    durationMustBeNumber: string;
    failedToLoadGuide: string;
    failedToUpdateGuide: string;
    failedToSaveGuide: string;
    unexpectedError: string;
  };

  /** Guide category display names (app-side i18n; keys match CATEGORY_NAME_TO_KEY in category-i18n). */
  guideCategories: {
    topHits: string;
    historical: string;
    modern: string;
    artsCulture: string;
    nature: string;
    hiddenGems: string;
    photoSpots: string;
    localLife: string;
    other: string;
  };

  // Translations Management
  translations: {
    manageTranslations: string;
    addTranslation: string;
    editTranslation: string;
    deleteTranslation: string;
    selectLanguage: string;
    chooseLanguage: string;
    original: string;
    noTranslations: string;
    translationTitle: string;
    translationDescription: string;
    languageAlreadyExists: string;
    translationInformation: string;
    updateTranslation: string;
    provideTranslation: string;
    language: string;
    languageCannotBeChanged: string;
    selectLanguageForTranslation: string;
    languagesAlreadyHaveTranslations: string;
    allLanguagesAdded: string;
    allLanguagesAddedDescription: string;
    /** Shown when adding a place translation and all supported languages already exist. */
    allLanguagesAddedDescriptionPlace: string;
    goBack: string;
    titlePlaceholder: string;
    descriptionPlaceholder: string;
    optionalDescription: string;
    failedToLoadGuide: string;
    failedToLoadTranslation: string;
    updatePlaceTranslation: string;
    providePlaceTranslation: string;
    translations: string;
    loadingTranslations: string;
    originalLanguage: string;
    thisGuideCreatedIn: string;
    translationsCount: string;
    /** e.g. "2 of 10 languages" for partial guide translation progress */
    translationProgressLanguages: string;
    noTranslationsYet: string;
    addTranslationsMessage: string;
    deleteTranslationConfirm: string;
    failedToLoadTranslations: string;
    failedToDeleteTranslation: string;
    titleRequired: string;
    titleMinLength: string;
    titleMaxLength: string;
    noDescription: string;
  };

  // Place (detail screen and shared place strings)
  place: {
    placeDetails: string;
    editPlace: string;
    manageTranslations: string;
    photos: string;
    location: string;
    map: string;
    viewInGuide: string;
    getDirections: string;
    sharePlace: string;
    loadingPlace: string;
    placeNotFound: string;
    goBack: string;
    placeOptions: string;
    failedToOpenMaps: string;
    startNavigation: string;
    viewOnMap: string;
    away: string;
    placeTranslations: string;
    originalLanguage: string;
    guide: string;
    stopLabel: string;
    noTranslationsYet: string;
    addTranslationsMessage: string;
    mapUnavailableTitle: string;
    mapUnavailableExpoGo: string;
    mapUnavailableNative: string;
    /** Open-in-maps picker title (native). */
    openInMapsDialogTitle: string;
    /** Open-in-maps picker message (native). */
    openInMapsDialogMessage: string;
  };

  // Errors
  errors: {
    failedToLoad: string;
    failedToSave: string;
    failedToDelete: string;
    networkError: string;
    unknownError: string;
    failedToDeleteLocalization: string;
  };

  // Guide Stops (manage stops in a guide)
  guideStops: {
    addStop: string;
    addMenuLabel: string;
    editStop: string;
    updateStop: string;
    addToGuide: string;
    deleteStop: string;
    reorderStops: string;
    reorderMenuLabel: string;
    exitReorderMode: string;
    exitReorderModeMenuLabel: string;
    searchLocation: string;
    searchPlaceholder: string;
    nameRequired: string;
    nameMinLength: string;
    nameMaxLength: string;
    translations: string;
    translationStatusOneLanguage: string;
    translationStatusLanguages: string;
    translationStatusOriginalOnly: string;
    noTranslations: string;
    deleteTranslationConfirm: string;
    languageRequired: string;
    selectLanguageForTranslation: string;
    translationSaved: string;
    translationUpdated: string;
    translationAdded: string;
    translationDeleted: string;
    namePlaceholder: string;
    descriptionPlaceholder: string;
    optionalDescription: string;
    stopOptions: string;
    guideStopsOptions: string;
    discardChanges: string;
    discardChangesMessage: string;
    removeStopConfirm: string;
    removeStopMessage: string;
    duplicateLocationDetected: string;
    duplicateLocationMessage: string;
    duplicateLocationQuestion: string;
    duplicateReason1: string;
    duplicateReason2: string;
    chooseDifferentLocation: string;
    addAnyway: string;
    deletePhoto: string;
    deletePhotoMessage: string;
    coverPhotoWarning: string;
    uploadingPhotos: string;
    loadingPlaceDetails: string;
    selectLocation: string;
    locationRequired: string;
    invalidCoordinates: string;
    selectValidLocation: string;
    searchError: string;
    failedToSearch: string;
    permissionRequired: string;
    grantPhotoPermission: string;
    failedToPickImage: string;
    somePhotosFailed: string;
    photosUploadedSuccessfully: string;
    stopRemoved: string;
    failedToDeleteStop: string;
    failedToRemoveStop: string;
    unexpectedError: string;
    failedToSaveOrder: string;
    orderSavedSuccessfully: string;
    unsavedChangesWarning: string;
    failedToUpdateStop: string;
    failedToCreateStop: string;
    typeToSearch: string;
    photosAdded: string;
    photoAdded: string;
    photos: string;
    reorderPhotosHint: string;
    addPhotosShowcaseHint: string;
    addPhotos: string;
    addMorePhotos: string;
    undoDeletePhoto: string;
    photoDeleted: string;
    stopUpdated: string;
    stopAdded: string;
    locationRequiredMessage: string;
    noStopsAdded: string;
    noStopsAddedMessage: string;
    keepAdding: string;
    finishAnyway: string;
    failedToAddStopToGuide: string;
    cover: string;
    searchForNewLocation: string;
    tapToSearchAndChangeLocation: string;
    loadingAddress: string;
    nameLabel: string;
    nameExamplePlaceholder: string;
    descriptionLabel: string;
    stopDescriptionPlaceholder: string;
    stopDescriptionCharacterCount: string;
    missingRequiredField: string;
    pleaseEnterNameForPlace: string;
    stopActions: string;
    selectLocationFromSearchResults: string;
    /** Accessibility label for clickable address that opens navigation with a pin (e.g. "View on map"). */
    viewAddressOnMap: string;
  };

  // Share Dialogs
  share: {
    sharePlace: string;
    shareGuide: string;
    shareRoute: string;
    scanToOpenInApp: string;
    loadingQRCode: string;
    shareLink: string;
    copyLink: string;
    copied: string;
    linkCopiedToClipboard: string;
    failedToShare: string;
    checkOutPlace: string;
    checkOutPlaceGeneric: string;
    checkOutGuide: string;
    checkOutGuideGeneric: string;
    checkOutRoute: string;
    checkOutRouteGeneric: string;
    wandrStop: string;
    wandrGuide: string;
    wandrRoute: string;
    failedToShareRetry: string;
    revokeShareLink: string;
    generateShareLink: string;
    generateShareLinkPlaceholder: string;
    shareLinkRevoked: string;
    revokeShareLinkFailed: string;
  };

  /** Shared itinerary (temporary link) resolve screen: expired / not found messages. */
  sharedRoute: {
    linkExpired: string;
    linkInvalid: string;
  };

  // Rating Dialog
  rating: {
    rateThisGuide: string;
    yourRating: string;
    yourReview: string;
    reviewPlaceholder: string;
    characters: string;
    delete: string;
    update: string;
    submit: string;
    excellent: string;
    great: string;
    good: string;
    fair: string;
    poor: string;
  };

  // Map
  map: {
    map: string;
    mapNotAvailableOnWeb: string;
    mapNotAvailableOnDevice: string;
    yourLocation: string;
    useThisLocationTitle: string;
    useLocationButton: string;
    resetNorth: string;
    centerOnRoute: string;
    noStops: string;
    locationLookupFailed: string;
    destination: string;
    /** Dialog title when location is off (my-location FAB). */
    locationOffDialogTitle: string;
    /** Dialog message when location is off (my-location FAB). */
    locationOffDialogMessage: string;
    /** Dismiss button in location-off dialog (short, e.g. "Not now"). */
    locationOffDialogDismiss: string;
    /** Pick location on map button a11y. */
    pickLocationOnMap: string;
  };

  // Compass
  compass: {
    walkingDistance: string;
    locationPermission: string;
    locationAccessNeededForCompass: string;
    /** Shown when location permission was denied; short message. */
    locationAccessOff: string;
    /** Shown when location is unavailable (e.g. airplane mode, GPS off). */
    locationUnavailable: string;
    /** Button to open device settings for the app. */
    openSettings: string;
    /** Shown in compass center when permission is granted but position is not yet available (e.g. after enabling location). */
    acquiringPosition: string;
    /** Shown when guide/place data was loaded from offline storage. */
    usingSavedGuide: string;
    congratulations: string;
    youHaveArrivedAt: string;
    startWalkingToActivate: string;
    testMode: string;
    noStopDataForTarget: string;
    viewFullDetails: string;
    continue: string;
    discoverThisSpot: string;
    nextStop: string;
    finish: string;
    arrivalSubtitleContinue: string;
    arrivalSubtitleContinueNoDetails: string;
    arrivalSubtitleFinal: string;
    arrivalSubtitleWander: string;
    availableOnlyOnMobile: string;
    availableOnlyOnMobileHint: string;
    searchNewLocation: string;
    leaveNavigation: string;
    followPointerInstruction: string;
    setDestinationPrompt: string;
    directionNorth: string;
    directionNorthEast: string;
    directionEast: string;
    directionSouthEast: string;
    directionSouth: string;
    directionSouthWest: string;
    directionWest: string;
    directionNorthWest: string;
    stopLocation: string;
    /** Rich tooltip title explaining walking distance and time estimates. */
    walkingDistanceEstimateHelpTitle: string;
    /** Rich tooltip body: straight-line / detour model and ETA buffer (no network routing). */
    walkingDistanceEstimateHelpBody: string;
    /** Accessibility label for the help icon next to walking distance/time. */
    walkingDistanceEstimateHelpIconA11y: string;
  };

  // Guide Management
  guideManagement: {
    guideDetails: string;
    myGuides: string;
    noGuides: string;
    deleteGuideConfirm: string;
    publishGuideConfirm: string;
    unpublishGuideConfirm: string;
    guideDeleted: string;
    guidePublished: string;
    guideUnpublished: string;
    unsavedChanges: string;
    unsavedChangesMessage: string;
    discardChanges: string;
    keepEditing: string;
    manageStopsTitle: string;
    deleteGuide: string;
    failedToDeleteGuideMessage: string;
    /** FAB label for creating a new guide. */
    newGuide: string;
    /** Button to save stop order in reorder mode. */
    saveOrder: string;
  };

  // Alerts and Messages
  alerts: {
    ok: string;
    cancel: string;
    languageRequired: string;
    nameRequired: string;
    titleRequired: string;
    selectLanguageMessage: string;
    enterTranslatedName: string;
    nameMinLengthMessage: string;
    nameMaxLengthMessage: string;
    translationSavedSuccess: string;
    translationUpdatedSuccess: string;
    translationAddedSuccess: string;
    failedToSaveTranslation: string;
    failedToSaveTranslationRetry: string;
    deleteTranslationConfirmMessage: string;
    areYouSure: string;
  };

  // Home Screen
  home: {
    signedInTitle: string;
    signedInMessage: string;
    signedOutTitle: string;
    signedOutMessage: string;
    goToAccount: string;
    welcome: string;
    createGuide: string;
    exploreGuides: string;
    myGuides: string;
    signIn: string;
    signUp: string;
    guestMode: string;
    whereWouldYouLikeToWander: string;
    searchForDestination: string;
    searchForNextStop: string;
    browseCuratedGuides: string;
    useThisLocationTitle: string;
    useThisLocationMessage: string;
    navigateToThisLocationTitle: string;
    navigateHere: string;
    droppedPin: string;
    selectedLocation: string;
    locationLookupFailed: string;
    couldNotResolveAddress: string;
    /** Note shown when location/address search returns no results (e.g. Navigate destination search). */
    locationSearchNoResultsNote: string;
    chooseDifferentDestination: string;
    /** Bottom sheet title when user has multiple stops on the itinerary. */
    yourStops: string;
    /** Singular label for search bar count, e.g. "1 stop". */
    stop: string;
    /** Plural label for search bar count, e.g. "2 stops". */
    stops: string;
    /** Alert title when clearing all stops from the search bar. */
    removeAllStopsTitle: string;
    /** Alert message when clearing all stops. */
    removeAllStopsMessage: string;
    /** Alert button to confirm removing all stops. */
    removeAllStopsConfirm: string;
    /** Button in stops list modal to clear all stops. */
    clearAllStops: string;
    /** Alert title when the selected place is already in the stops list. */
    stopAlreadyInListTitle: string;
    /** Alert message when the selected place is already in the stops list. */
    stopAlreadyInListMessage: string;
    /** Toolbar and share sheet title for sharing the itinerary (list of stops). */
    shareRoute: string;
    /** Save (bookmark-plus) icon: create a guide from the current itinerary. */
    saveRouteAsGuide: string;
    /** Alert message when guest taps save itinerary as guide: sign-in required. */
    signInToSaveGuideMessage: string;
    /** Modal title when creating a guide from the itinerary. */
    createGuideFromRoute: string;
    /** Submit button in the save-itinerary-as-guide modal. */
    createGuideFromRouteSubmit: string;
    /** Route toolbar hint: reorder stops from the list. */
    hintReorderStops: string;
    /** Itinerary toolbar hint: saved itineraries stay in your guides. */
    hintSavedRoutesStayInGuides: string;
    /** Save (bookmark) icon: save place to a list. */
    savePlaceToList: string;
    /** Modal title when saving a place to one or more lists. */
    saveToListModalTitle: string;
    /** Button to add the place to selected lists. */
    addToSelectedLists: string;
    /** Button to apply list membership changes for a place. */
    updatePlaceLists: string;
    /** Section title in save-to-list modal for lists that already contain the place. */
    alreadyInListSection: string;
    /** Accessibility label when place is already in one or more lists (filled bookmark). */
    placeAlreadyInLists: string;
    /** Alert message when guest taps save place: sign-in required. */
    signInToSavePlaceMessage: string;
    /**
     * Navigate destination sheets: walking ETA from user to pin when within app radius.
     * Placeholder {time} is formatted walking duration (e.g. from formatWalkingTimeSeconds).
     */
    destinationSheetWalkingTime: string;
    /** Same sheets, when adding to an itinerary: walking ETA from the previous stop to the pin. */
    destinationSheetWalkingTimeFromPrevious: string;
    /**
     * Shown under address while estimated walk time loads; straight-line distance from user to pin.
     * Placeholder {distance} from formatDistanceFromMeters.
     */
    destinationSheetStraightLineDistance: string;
    /** Same sheets, when adding to an itinerary: straight-line distance from previous stop to the pin. */
    destinationSheetStraightLineDistanceFromPrevious: string;
    /** Alert title: offer to restore a saved Wander itinerary after reopening the app. */
    wanderDraftContinueTitle: string;
    /** Alert message for restoring an in-progress itinerary on the Home tab. */
    wanderDraftContinueMessage: string;
    /** Alert button to load the saved itinerary onto the map. */
    wanderDraftContinue: string;
    /** Alert button to discard the saved draft. */
    wanderDraftDiscard: string;
  };

  // Explore Screen
  explore: {
    exploreGuides: string;
    sortAndFilters: string;
    noGuidesFound: string;
    searchGuides: string;
    searchByNameOrText: string;
    explore: string;
    featuredGuides: string;
    yourLocation: string;
    recent: string;
    popular: string;
    rating: string;
    oldest: string;
    distance: string;
    loadingGuides: string;
    tryDifferentSearch: string;
    filtersAndSort: string;
    searchByLocation: string;
    findGuidesNearCity: string;
    searchForLocation: string;
    searchRadius: string;
    searchRadiusCategory: string;
    setLocationInSearchBarToFilter: string;
    showsGuidesWithin: string;
    languageFilterHint: string;
    minimumRating: string;
    category: string;
    any: string;
    sortBy: string;
    mostRecent: string;
    mostPopular: string;
    highestRated: string;
    closest: string;
    duration: string;
    applyFilters: string;
    clear: string;
    trendingGuides: string;
    popularGuidesWithRating: string;
    guidesNearYouTitle: string;
    guidesInLocationTitle: string;
    guidesByDistanceSubtitle: string;
    allGuidesTitle: string;
    allGuidesSubtitle: string;
    sortDirection: string;
    sortAscending: string;
    sortDescending: string;
    useMyLocation: string;
    pickedLocationLabel: string;
    emptyStateMessageWithFilters: string;
    beFirstToAddGuideCta: string;
    addGuideCta: string;
    signInToPublishGuideMessage: string;
    clearFilters: string;
    active: string;
    availableInMyLanguage: string;
    searchForLocationPlaceholder: string;
    startsNear: string;
    minWalkToStart: string;
    minWalkLabel: string;
    ratingExcellent: string;
    ratingVeryGood: string;
    ratingGood: string;
    ratingOkay: string;
    ratingNoRatings: string;
    ratingBad: string;
    ratingFormat: string;
    durationLabel: string;
    toStartLabel: string;
    guide: string;
    guides: string;
    guidesFound: string;
    viewDetailsFor: string;
    guideDetailsTitle: string;
    clearSelection: string;
    error: string;
    unexpectedError: string;
    guideDetails: string;
    translationCompleteness: string;
    completeTranslationsOnlyHint: string;
    completeTranslationsOnly: string;
    chooseFreelyHint: string;
    tapToStartHint: string;
    walkCount: string;
    walksCount: string;
  };

  // Saved Screen
  saved: {
    savedGuides: string;
    noSavedGuides: string;
    signInToSave: string;
    saved: string;
    liked: string;
    likedGuides: string;
    downloaded: string;
    noLikedGuides: string;
    /** Empty state title when user has no downloaded guides. */
    noDownloadedGuides: string;
    exploreAndSave: string;
    exploreAndLike: string;
    signInRequired: string;
    signInToAccessSaved: string;
    /** Alert body when guest taps Saved > Guides > Liked. */
    signInToAccessLiked: string;
    /** Alert body when guest taps Saved > Guides > My guides. */
    signInToAccessMyGuides: string;
    noGuidesFound: string;
    tryDifferentSearch: string;
    loadingGuides: string;
    signIn: string;
    /** Empty state for downloaded tab: download guides for offline access. */
    downloadHintEmptyState: string;
    /** Tab: Places (saved place lists). */
    places: string;
    /** Tab: Guides (saved/liked/downloaded guides). */
    guides: string;
    /** List item: Saved guides. */
    savedGuidesItem: string;
    /** List item: Liked guides. */
    likedGuidesItem: string;
    /** List item: Downloaded guides. */
    downloadedGuidesItem: string;
    /** Empty state: no place lists yet. */
    noPlaceListsYet: string;
    /** Empty state hint: save a place from the map. */
    saveAPlaceFromMap: string;
    /** Button to create a new place list. */
    createPlaceList: string;
    /** Label for list name field. */
    placeListName: string;
    placeListNamePlaceholder: string;
    /** Label for visible on map toggle. */
    visibleOnMap: string;
    /** Label for color picker (Create/Edit list). */
    color: string;
    /** Edit list button/title. */
    editPlaceList: string;
    /** Delete list app bar action (accessibility label). */
    deletePlaceList: string;
    /** Delete list confirmation title. */
    deletePlaceListTitle: string;
    /** Delete list confirmation message (places stay saved, only removed from this list). */
    deletePlaceListMessage: string;
    /** Virtual list name for saved places not in any list. */
    uncategorizedListName: string;
    /** Uncategorized row: "{{count}} place" (singular). */
    placeCountOne: string;
    /** Uncategorized row: "{{count}} places" (plural). */
    placeCountOther: string;
    /** Error loading place lists: retry button. */
    retry: string;
    /** Error loading place lists message. */
    failedToLoadPlaceLists: string;
    /** Swipe action hint for edit action in list rows. */
    swipeLeftToRevealEditAction: string;
    /** Swipe action hint for delete action in list rows. */
    swipeLeftToRevealDeleteAction: string;
    /** Save list error shown when selected color is invalid. */
    placeListSaveColorValidationError: string;
    /** Save list generic error fallback. */
    placeListSaveFailed: string;
    /** Empty state: no places in this list. */
    noPlacesInList: string;
    /** Empty state: no places in Uncategorized. */
    noPlacesInUncategorized: string;
    /** Remove place from list action. */
    removePlaceFromList: string;
    /** Unsave a place entirely (uncategorized list swipe action). */
    unsavePlace: string;
    /** Button to open icon picker (Create/Edit list). */
    chooseIcon: string;
    /** Placeholder for icon search in picker. */
    searchIconsPlaceholder: string;
    /** Empty state when no icons match search. */
    noIconsMatch: string;
    /** Title for icon category filter modal in icon picker. */
    iconCategories: string;
    /** Label for saved place display name field. */
    displayNameLabel: string;
    /** Placeholder for display name (e.g. John's summer house). */
    displayNamePlaceholder: string;
    /** Edit name dialog title / row accessibility label. */
    editDisplayName: string;
    /** Button to clear custom display name. */
    clearDisplayName: string;
    /** Label for saved place notes field. */
    notesLabel: string;
    /** Placeholder for notes field (e.g. opening hours, reminders). */
    notesPlaceholder: string;
    /** Place list row: open this place on the map (accessibility label). */
    openOnMap: string;
  };

  // My Guides Screen
  myGuides: {
    /** Filter tab: show all guides. */
    filterAll: string;
    /** Filter tab: show published only. */
    filterPublished: string;
    /** Filter tab: show drafts only. */
    filterDraft: string;
    signInRequired: string;
    signInRequiredMessage: string;
    guidePublishedSuccess: string;
    guideUnpublishedSuccess: string;
    guideDeletedSuccess: string;
    failedToPublishGuide: string;
    failedToUnpublishGuide: string;
    failedToDeleteGuide: string;
    unexpectedError: string;
    pleaseTryAgain: string;
    searchGuides: string;
    exportGuides: string;
    importGuides: string;
    guideExported: string;
    guideImportedWithNStops: string;
    invalidFile: string;
    signInRequiredForImportExport: string;
    importSuccess: string;
    exportFailed: string;
    importFailed: string;
    selectFile: string;
    importDescription: string;
    exportDescription: string;
    exportSelected: string;
    guidesExported: string;
    downloadTemplate: string;
    /** Empty state: no guides match search. */
    noGuidesFound: string;
    /** Empty state: no published guides yet. */
    noPublishedGuidesYet: string;
    /** Empty state: no drafts yet. */
    noDraftsYet: string;
    /** Empty state: no guides yet. */
    noGuidesYet: string;
    /** Empty state: try different search term. */
    tryDifferentSearchTerm: string;
    /** Empty state: create first guide CTA. */
    createFirstGuideHint: string;
  };

  // Account Screen
  accountScreen: {
    profile: string;
    account: string;
    accountData: string;
    editYourData: string;
    emailAddress: string;
    usernameLabel: string;
    signOut: string;
    editProfile: string;
    myGuides: string;
    addGuide: string;
    signIn: string;
    signUp: string;
    changePhoto: string;
    addPhoto: string;
    uploadPhoto: string;
    removePhoto: string;
    firstName: string;
    lastName: string;
    displayName: string;
    username: string;
    email: string;
    description: string;
    displayNameHelper: string;
    usernameHelper: string;
    emailHelper: string;
    descriptionHelper: string;
    saveChanges: string;
    requiredFields: string;
    discardChanges: string;
    discardChangesMessage: string;
    permissionRequired: string;
    grantPhotoPermission: string;
    failedToPickImage: string;
    firstNameRequired: string;
    lastNameRequired: string;
    displayNameRequired: string;
    usernameRequired: string;
    usernameMinLength: string;
    usernameInvalidCharacters: string;
    usernameTaken: string;
    emailRequired: string;
    invalidEmail: string;
    profileUpdatedSuccess: string;
    /** Shown when user changed email and must confirm it via the link sent to the new address. */
    emailChangeConfirmationSent: string;
    /** Title on the screen shown after opening the email change confirmation link. */
    emailUpdatedSuccessTitle: string;
    /** Short message on the email-updated success screen. */
    emailUpdatedSuccessMessage: string;
    /** Title on the screen after confirming email (e.g. sign-up verification). */
    emailConfirmedSuccessTitle: string;
    /** Short message on the email-confirmed success screen. */
    emailConfirmedSuccessMessage: string;
    failedToUpdateProfile: string;
    seeMore: string;
    seeLess: string;
    /** Accessibility label for Account tab identity row (opens public profile). */
    viewPublicProfileA11y: string;
    accountDetails: string;
    guidesLabel: string;
    general: string;
    preferences: string;
    security: string;
    changePassword: string;
    setNewPassword: string;
    currentPassword: string;
    currentPasswordRequired: string;
    newPassword: string;
    confirmNewPassword: string;
    changePasswordSuccess: string;
    changePasswordFailed: string;
    passwordMismatch: string;
    passwordTooShort: string;
    /** Helper text shown below the new password field (minimum length requirement). */
    newPasswordMinLengthHint: string;
    currentPasswordIncorrect: string;
    deleteAccount: string;
    deleteAccountConfirmTitle: string;
    deleteAccountConfirmMessage: string;
    deleteAccountConfirmButton: string;
  };

  // Profile Screen (public profile view when opening a user's profile)
  profileScreen: {
    viewAccount: string;
    profileNotFound: string;
    /** Button to go back when profile not found. */
    goBack: string;
    /** Fallback app bar title when no name/username. */
    profile: string;
    previewVerifyEmailScreen: string;
    /** Shown when viewing another user's profile and they have no guides. */
    noGuidesYet: string;
    /** Shown when viewing own profile and user has no guides. */
    noGuidesYetOwn: string;
  };

  // Auth Screen
  auth: {
    signIn: string;
    signUp: string;
    email: string;
    password: string;
    confirmPassword: string;
    forgotPassword: string;
    createAccount: string;
    alreadyHaveAccount: string;
    dontHaveAccount: string;
    emailAddressLabel: string;
    firstNameLabel: string;
    lastNameLabel: string;
    usernameLabel: string;
    fillInAllFields: string;
    accountExists: string;
    signUpFailed: string;
    checkYourEmail: string;
    welcome: string;
    accountCreatedSuccess: string;
    pleaseEnterEmailAddress: string;
    passwordResetEmailSent: string;
    invalidEmailOrPassword: string;
    verifyEmailBeforeSignIn: string;
    noUserDataFromSignIn: string;
    verifyEmailCheckInbox: string;
    profileNotFoundSignUpAgain: string;
    unexpectedErrorTryAgain: string;
    pleaseEnterValidEmail: string;
    passwordMinLength: string;
    usernameMinLength: string;
    usernameInvalidCharacters: string;
    usernameCheckingAvailability: string;
    usernameAvailable: string;
    usernameUnavailable: string;
    usernameAvailabilityCheckFailed: string;
    usernameTaken: string;
    accountExistsUseDifferentEmail: string;
    failedToCreateAccount: string;
    permissionDeniedCreatingProfile: string;
    failedToCreateProfile: string;
    failedToCreateProfileNoData: string;
    failedToCreateUserProfile: string;
    accountCreatedVerifyEmail: string;
    noUserLoggedIn: string;
    failedToUpdateProfileNoData: string;
    unexpectedErrorUpdatingProfile: string;
    noEmailAssociatedWithAccount: string;
    currentPasswordInvalid: string;
    emailAlreadyVerified: string;
    noAccountFoundWithEmail: string;
    noAccessTokenInUrl: string;
    sessionCreatedEmailNotVerified: string;
    verificationCompletedNoUserData: string;
    noSession: string;
    verificationEmailSent: string;
    acceptTermsRequired: string;
    passwordResetInstructions: string;
    signInToYourAccount: string;
    useDifferentEmail: string;
    sendAgain: string;
    sendResetInstructions: string;
    wrongAccount: string;
    goBackToSignIn: string;
    iAcceptThe: string;
    rememberYourPassword: string;
    /** Shown when reset-password link is expired or invalid; CTA to request a new one from sign-in. */
    resetLinkExpiredMessage: string;
    /** Button on expired reset-password page: go to sign-in (profile) to use Forgot password. */
    goToSignIn: string;
  };

  // Account screen – sign out and contact support
  accountScreenSignOut: {
    signOutConfirmTitle: string;
    signOutConfirmMessage: string;
    contactSupportTitle: string;
    contactSupportMessage: string;
  };

  // Navigation screen (route/navigation view)
  navigationScreen: {
    title: string;
    /** Hint shown in the stops list modal for reordering (e.g. "Long press and drag to reorder"). */
    reorderHint: string;
    /** Stops list modal: total estimated walking time for the itinerary. Placeholder: {time} (e.g. "25 min"). */
    estimatedWalkingTime: string;
    /** Stops list modal: walking time for legs between stops only (no approach leg). Placeholder: {time}. */
    estimatedWalkingTimeBetweenStops: string;
    /** Stops list: label for first stop when not current (e.g. "First stop"). */
    firstStop: string;
    /** Stops list: distance line for current target — "{distance} from you · {time}". */
    stopDistanceFromYou: string;
    /** Stops list: distance line for non-current — "{distance} from previous · {time}". */
    stopDistanceFromPrevious: string;
    /** Stops list row when walking time is not ready yet: shows distance plus a short updating hint. */
    stopListWalkingRoutePendingWithDistance: string;
    /** Replaces {time} in estimated-walking header lines until a numeric estimate is available. */
    walkingTimePendingPlaceholder: string;
    /** Alert title when exiting reorder with unsaved changes. */
    discardReorderTitle: string;
    /** Alert message when exiting reorder with unsaved changes. */
    discardReorderMessage: string;
    /** Menu item to remove a stop from the temporary itinerary. */
    removeFromRoute: string;
    /** FAB label and modal title for adding a stop to the temporary itinerary. */
    addStopToRoute: string;
    /** Route stop sheet: remove this stop (parallel wording to addStopToRoute). */
    removeStopFromRoute: string;
    /** Bottom sheet CTA: launch navigation to the selected stop. */
    startNavigation: string;
    /** Compass route-stop sheet: retarget the current navigation stop. */
    goToThisStop: string;
    /** Bottom sheet CTA: open the selected stop's place details page when available. */
    viewPlacePage: string;
    /** First-selection sheet only: start building a multi-stop itinerary (secondary button). */
    startRoute: string;
    /** Alert title when exiting with unsaved itinerary changes. */
    discardRouteChangesTitle: string;
    /** Alert message when exiting with unsaved itinerary changes. */
    discardRouteChangesMessage: string;
    /** Alert button to confirm exit and discard. */
    exitAnyway: string;
    /** Error when compass/navigation is opened without required params. */
    missingNavigationParams: string;
    /** Error when navigation params are invalid. */
    invalidNavigationParams: string;
    /** Button label for reordering stops by distance from user. */
    reorderByDistance: string;
    /** Accessibility label for reorder-by-distance button. */
    reorderByDistanceAccessibilityLabel: string;
    /** Spotlight hint text when first opening stops list with reorder-by-distance button. */
    hintReorderByDistance: string;
    /** Tip dialog title when user first opens the full-screen stops list on Navigate. */
    stopsListReorderTipTitle: string;
    /** Tip dialog message: reorder by long-press/drag, delete by swipe left. */
    stopsListReorderTipMessage: string;
    /** Tip dialog title when user first enters Compass with navigation. */
    compassReorderTipTitle: string;
    /** Tip dialog message: add, delete, or reorder stops in compass. */
    compassReorderTipMessage: string;
    /** First-open compass tip title for the list button (bottom-right). */
    compassListButtonTipTitle: string;
    /** First-open compass tip message for reordering/deleting stops from the list. */
    compassListButtonTipMessage: string;
    /** First-open compass tip title for the map button (bottom-right). */
    compassMapButtonTipTitle: string;
    /** First-open compass tip message for map route/stops view and adding stops. */
    compassMapButtonTipMessage: string;
    /** First-open compass tip title for settings customization guidance. */
    compassSettingsTipTitle: string;
    /** First-open compass tip message for Settings -> Navigation customization. */
    compassSettingsTipMessage: string;
    /** Compass step 3: add-stop FAB hint title. */
    addStopFabHintTitle: string;
    /** Compass step 3: add-stop FAB hint message. */
    addStopFabHintMessage: string;
    /** Route toolbar hint title for first-time start-navigation FAB discovery. */
    startNavigationTipTitle: string;
    /** Route toolbar hint message for first-time start-navigation FAB discovery. */
    startNavigationTipMessage: string;
    /** Bottom sheet: discard unconfirmed stop / dropped pin at end of route. */
    routeStopCancelPending: string;
    /** Bottom sheet: center map on the selected stop. */
    routeStopCenterOnStop: string;
    /** Bottom sheet: open full-screen stops list (reorder, navigate). */
    routeStopOpenStopsList: string;
    /** Dialog title: resume walking navigation after the app was closed. */
    resumeNavigationTitle: string;
    /** Dialog body: explain resuming the previous route. */
    resumeNavigationMessage: string;
    /** Dialog button: open compass with the saved route. */
    resumeNavigationResume: string;
    /** Dialog button: dismiss and clear the saved session. */
    resumeNavigationCancel: string;
    /** Stops list action: mark one stop as visited/completed. */
    markStopVisited: string;
    /** Stops list action: revert a visited stop back to active. */
    markStopUnvisited: string;
    /** Prefix displayed in stop supporting text for completed stops. */
    stopMarkedVisitedPrefix: string;
  };

  // Email verification screen
  emailVerification: {
    screenTitle: string;
    pleaseEnterEmailAddress: string;
    verificationEmailSent: string;
    failedToSendVerification: string;
    resendVerificationEmail: string;
  };

  // Guide detail – translation banners
  guideDetailTranslation: {
    translationNotAvailable: string;
    partiallyTranslated: string;
    notAvailableInLanguage: string;
    showingLanguage: string;
    originalLanguage: string;
    partialNotice: string;
  };

  // Errors shown in alerts (generic messages)
  errorsGeneric: {
    failedToLoadGuidesPleaseTryAgain: string;
    failedToLoadStopData: string;
    failedToLoadLocalizationData: string;
    failedToSaveStopOrder: string;
    failedToLoadMap: string;
  };

  // Settings
  settings: {
    title: string;
    account: string;
    signIn: string;
    signOut: string;
    signedInAs: string;
    language: string;
    appLanguage: string;
    /** Shown below app bar on the app language preference screen. */
    appLanguageScreenDescription: string;
    appearance: string;
    /** Shown below app bar on the appearance preference screen. */
    appearanceScreenDescription: string;
    appearanceLight: string;
    appearanceDark: string;
    appearanceSystem: string;
    defaultSort: string;
    /** Shown below app bar on the default sort preference screen. */
    defaultSortScreenDescription: string;
    defaultSortDistance: string;
    defaultSortRecent: string;
    defaultSortPopular: string;
    defaultSortRating: string;
    defaultSortDuration: string;
    distanceUnit: string;
    /** Shown below app bar on the distance unit preference screen. */
    distanceUnitScreenDescription: string;
    distanceUnitMetric: string;
    distanceUnitImperial: string;
    defaultView: string;
    defaultViewList: string;
    defaultViewCard: string;
    /** Shown below app bar on the default view (guide cards) preference screen. */
    defaultViewScreenDescription: string;
    guideStopsView: string;
    guideStopsViewList: string;
    guideStopsViewCard: string;
    /** Shown below app bar on the guide stops view preference screen. */
    guideStopsViewScreenDescription: string;
    defaultRadius: string;
    /** Shown below app bar on the default radius preference screen. */
    defaultRadiusScreenDescription: string;
    defaultRadiusValue: string;
    mapStyle: string;
    /** Shown below app bar on the map style preference screen. */
    mapStyleScreenDescription: string;
    mapStyleStandard: string;
    mapStyleSatellite: string;
    navigation: string;
    /** Shown below app bar on the navigation preference screen. */
    navigationScreenDescription: string;
    navigationDescription: string;
    navigationPreview: string;
    /** Button to open compass preview in a phone-sized modal. */
    navigationShowInPhone: string;
    /** Button to open the real Compass screen in a modal (e.g. from preferences). */
    navigationOpenCompassScreen: string;
    navigationShowWalkingTime: string;
    navigationShowWalkingTimeDescription: string;
    navigationEtaBuffer: string;
    /** ETA buffer screen: explains straight-line + detour walking model and extra % on top. */
    navigationEtaBufferScreenDescription: string;
    navigationEtaBufferValue: string;
    navigationShowDistance: string;
    navigationShowDistanceDescription: string;
    navigationShowDistanceLabel: string;
    navigationShowDistanceLabelDescription: string;
    navigationShowAddress: string;
    navigationShowAddressDescription: string;
    navigationShowCompassNorth: string;
    navigationShowCompassNorthDescription: string;
    navigationShowCardinalDirections: string;
    navigationShowCardinalDirectionsDescription: string;
    navigationShowDirectionBeam: string;
    navigationShowDirectionBeamDescription: string;
    navigationShowArrowBar: string;
    navigationShowArrowBarDescription: string;
    navigationArrivalRadius: string;
    /** Shown below app bar on the arrival radius preference screen. */
    arrivalRadiusScreenDescription: string;
    navigationArrivalRadiusDescription: string;
    arrivalRadiusValue: string;
    replayOnboarding: string;
    replayOnboardingDescription: string;
    feedback: string;
    sendFeedback: string;
    helpAndSupport: string;
    viewGuide: string;
    viewAppGuide: string;
    helpDesk: string;
    resetTips: string;
    tipsResetConfirmation: string;
    contactSupport: string;
    legal: string;
    privacyPolicy: string;
    termsOfUse: string;
    appInformation: string;
    version: string;
    rateWandr: string;
    viewOnAppStore: string;
    visitLandingPage: string;
    dangerZone: string;
  };

  // Privacy Policy screen (public at /privacy and Account → Legal)
  privacy: {
    lastUpdated: string;
    overview: string;
    overviewBody: string;
    informationWeCollect: string;
    informationWeCollectBody: string;
    howWeUse: string;
    howWeUseBody: string;
    location: string;
    locationBody: string;
    dataWeDoNotCollect: string;
    dataWeDoNotCollectBody: string;
    thirdParties: string;
    thirdPartiesBody: string;
    retention: string;
    retentionBody: string;
    yourRights: string;
    yourRightsBody: string;
    changes: string;
    changesBody: string;
    contact: string;
    contactBody: string;
  };

  // Terms of Use screen (public at /terms and Account → Legal)
  terms: {
    lastUpdated: string;
    acceptance: string;
    acceptanceBody: string;
    descriptionOfService: string;
    descriptionOfServiceBody: string;
    eligibility: string;
    eligibilityBody: string;
    accounts: string;
    accountsBody: string;
    acceptableUse: string;
    acceptableUseBody: string;
    userContent: string;
    userContentBody: string;
    intellectualProperty: string;
    intellectualPropertyBody: string;
    privacy: string;
    privacyBody: string;
    /** Label for the inline link to the Privacy Policy (e.g. "Privacy Policy"). */
    privacyLinkLabel: string;
    safetyDisclaimer: string;
    safetyDisclaimerBody: string;
    disclaimers: string;
    disclaimersBody: string;
    limitationOfLiability: string;
    limitationOfLiabilityBody: string;
    termination: string;
    terminationBody: string;
    governingLaw: string;
    governingLawBody: string;
    contact: string;
    contactBody: string;
  };

  // Help desk (in-app help screen and web landing help page)
  help: {
    /** Main heading on the web help page (e.g. "How can we help you?"). */
    pageTitle: string;
    intro: string;
    /** Placeholder for the help search bar (search in titles and content). */
    searchPlaceholder: string;
    /** Hint below search: browse topics below. */
    searchHint: string;
    /** Shown when search returns no matching articles. */
    noResults: string;
    /** Title for the FAQ-style accordion page (e.g. "Frequently asked questions"). */
    faqTitle: string;
    /** Link text in accordion body to open the full article (e.g. "Read full article"). */
    readFullArticle: string;
    /** Label for "See all" link at the bottom of each help section card (e.g. "See all"). */
    seeAll: string;
    /** Heading shown above step-by-step list in an article. */
    stepsTitle: string;
    gettingStarted: {
      title: string;
      items: HelpArticleItem[];
    };
    accountAndPreferences: {
      title: string;
      items: HelpArticleItem[];
    };
    troubleshooting: {
      title: string;
      items: HelpArticleItem[];
    };
  };

  // Onboarding
  onboarding: {
    chooseLanguage: string;
    chooseLanguageDescription: string;
    detectedLanguage: string;
    chooseDistanceUnit: string;
    chooseDistanceUnitDescription: string;
    /** Skip onboarding (intro step). */
    skip: string;
    /** Location step title (spotlight onboarding). */
    locationStepTitle: string;
    /** Location step body (spotlight onboarding). */
    locationStepBody: string;
    /** Alert title when location request returns denied (e.g. replay onboarding). */
    locationDeniedAlertTitle: string;
    /** Alert message when location denied; suggest enabling in Settings. */
    locationDeniedAlertMessage: string;
    /** Spotlight intro step (full-screen). */
    introTitle: string;
    introSubtitle: string;
    introBody: string;
    introButtonLabel: string;
    /** Main screen step (full-screen): this is the main app screen, Paris example. */
    mainScreenTitle: string;
    mainScreenBody: string;
    mainScreenButtonLabel: string;
    /** Paris demo: search step. */
    navigateSearchTitle: string;
    navigateSearchBody: string;
    navigateSearchButtonLabel: string;
    /** Paris demo: pin step. */
    navigatePinTitle: string;
    navigatePinBody: string;
    navigatePinButtonLabel: string;
    /** Paris demo: create itinerary step. */
    navigateCreateItineraryTitle: string;
    navigateCreateItineraryBody: string;
    navigateCreateItineraryButtonLabel: string;
    /** Paris demo: add stops step. */
    navigateAddStopsTitle: string;
    navigateAddStopsBody: string;
    navigateAddStopsButtonLabel: string;
    /** Paris demo: start navigation step (transition to compass). */
    navigateStartTitle: string;
    navigateStartBody: string;
    navigateStartButtonLabel: string;
    /** Spotlight direction step. */
    directionTitle: string;
    directionBody: string;
    directionButtonLabel: string;
    /** Spotlight distance step. */
    distanceTitle: string;
    distanceBody: string;
    distanceButtonLabel: string;
    /** Spotlight arrival step. */
    arrivalTitle: string;
    arrivalBody: string;
    arrivalButtonLabel: string;
    /** Spotlight community step (final). */
    communityTitle: string;
    communityBody: string;
    communityButtonLabel: string;
  };
};
