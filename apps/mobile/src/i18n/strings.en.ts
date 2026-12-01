// Every user-facing string in the app.
// Rules: calm, short, present tense. No exclamation marks or emojis in UI text.
// `{var}` = interpolated with t. `**text**` = bold span, rendered by <RichText> / <StepList>.
// Same words everywhere: "guardian", "SOS", "live location", "response team".
// Plurals: keys ending in `_one` / `_other`, picked with tn.

export const strings = {
  app: {
    name: "SafeTrack",
  },

  common: {
    tryAgain: "Try again",
    retry: "Retry",
    cancel: "Cancel",
    ok: "OK",
    back: "Back",
    close: "Close",
    continue: "Continue",
    save: "Save",
    done: "Done",
    fix: "Fix",
    notNow: "Not now",
    skip: "Skip",
    openSettings: "Open settings",
    call112: "Call 112",
    loading: "Loading…",
    saving: "Saving…",
    sending: "Sending…",
    copyLink: "Copy link",
    shareLink: "Share link",
    linkCopied: "Link copied",
    showPassword: "Show password",
    hidePassword: "Hide password",
    more: "More options",
    plusMore: "+{k} more",
    required: "Required",
    optional: "Optional",
  },

  // Screen-reader-only labels and announcements.
  a11y: {
    sosButton: "Emergency SOS",
    sosButtonHint: "Double-tap and hold for 1.5 seconds to send an SOS to your guardians.",
    sosActionSend: "Send SOS",
    sosDisabled: "Emergency SOS is unavailable while an SOS is open.",
    holdProgress: "Keep holding. {percent} percent.",
    countdownStart: "Sending SOS in {n} seconds",
    countdownTick: "{n}",
    countdownDone: "Sending SOS now",
    cancelSos: "Cancel SOS, I'm OK",
    call112: "Call 112 emergency number",
    imSafe: "End SOS, I'm safe",
    statusBar: "Safety status: {text}. Double-tap for details.",
    statusDot: "Safety status: {text}",
    stepProgress: "Step {step} of {total}",
    loading: "Loading",
    timelineDone: "{label}, done at {time}",
    timelineCurrent: "{label}, in progress",
    timelinePending: "{label}, not yet",
    goBack: "Go back",
    closeScreen: "Close",
    selected: "Selected",
    guardianRow: "{name}, {status}",
    deliveryRow: "{name}, Telegram, {status}",
  },

  // banner strings. Never show raw errors.
  errors: {
    network: "Can't reach SafeTrack. Check your internet connection and try again.",
    server: "Something went wrong on our side. Please try again in a moment.",
    rateLimited: "Too many attempts. Please wait a minute and try again.",
    invalidFields: "Some details aren't valid. Check the highlighted fields.",
    sessionExpired: "Your session expired. Please log in again.",
    // ApiError kind → message
    api: {
      network: "No connection to SafeTrack. We'll keep trying.",
      timeout: "The server is taking too long. Retrying…",
      unauthorized: "Session expired",
      forbidden: "You don't have access to this.",
      notFound: "Not found.",
      rateLimited: "Too many attempts. Wait a minute.",
      server: "Server problem. We'll keep trying.",
      parse: "Unexpected response from SafeTrack. Please try again.",
      unknown: "Something went wrong. Please try again.",
    },
  },

  boot: {
    sessionExpiredToast: "Your session expired. Please log in again.",
  },

  welcome: {
    title: "SafeTrack",
    tagline: "Share your live location and get help fast when you need it.",
    bulletLive: "Live location for the people you trust",
    bulletSos: "Hold one button to send an SOS",
    bulletTelegram: "Alerts reach your guardians on Telegram",
    createAccount: "Create account",
    haveAccount: "I already have an account",
    consent: "By continuing you agree to share your location only with the people you choose.",
    escapeLink: "In danger? Get help without an account",
  },

  register: {
    title: "Create your account",
    nameLabel: "Full name",
    phoneLabel: "Mobile number",
    passwordLabel: "Password",
    passwordHelper: "At least 8 characters",
    passwordPlaceholder: "Choose a password",
    namePlaceholder: "e.g. Aanya Sharma",
    phonePlaceholder: "98765 43210",
    failed: "Couldn't create your account. Please try again.",
    submit: "Create account",
    submitting: "Creating account…",
    haveAccountPrompt: "Already have an account?",
    logIn: "Log in",
    errors: {
      name: "Enter your name (at least 2 letters).",
      phone: "Enter a valid 10-digit Indian mobile number.",
      password: "Use at least 8 characters.",
      phoneTaken: "This number already has an account.",
    },
    logInInstead: "Log in instead",
  },

  login: {
    title: "Log in",
    loginLabel: "Mobile number or email",
    passwordLabel: "Password",
    submit: "Log in",
    submitting: "Logging in…",
    newPrompt: "New to SafeTrack?",
    createAccount: "Create account",
    forgot: "Forgot your password? Ask your SafeTrack administrator to reset it.",
    loginPlaceholder: "e.g. 9876543210 or you@example.com",
    passwordPlaceholder: "Your password",
    failed: "Couldn't log in. Check your connection and try again.",
    errors: {
      loginEmpty: "Enter your mobile number or email.",
      passwordEmpty: "Enter your password.",
      mismatch: "That mobile number/email and password don't match.",
      responder: "This account is for responders. Please use the SafeTrack dashboard on the web.",
    },
  },

  onboarding: {
    stepOf: "Step {step} of {total}",
    skip: "Skip",
    whatYoullSee: "What you'll see",
    done: "Done",
    leave: {
      title: "Leave setup?",
      body: "You can finish it later from Settings.",
      leave: "Leave setup",
      stay: "Continue setup",
    },
    location: {
      title: "Allow location",
      body: "SafeTrack sends your location to your guardians only when you share it or press SOS. It never tracks you in the background otherwise.",
      hint: "Choose **While using the app** and keep **Precise** on.",
      primary: "Allow location",
      blockedBody: "Location is off for SafeTrack. Open Settings › Permissions › Location and choose **Allow only while using the app**.",
      openSettings: "Open settings",
      continueWithout: "Continue without location",
      continueWithoutWarning: "SOS will send without a map location.",
    },
    precise: {
      warning: "Precise location is off. Guardians would only see an area of about 3 km. Turn on **Use precise location**.",
      openSettings: "Open settings",
      continueAnyway: "Continue anyway",
    },
    background: {
      title: "Keep sharing when your screen is off",
      body: "During an SOS or while sharing, your phone is usually in your pocket. Android needs **Allow all the time** so SafeTrack can keep sending your location with the screen locked.",
      hint: "On the next screen tap **Permissions › Location › Allow all the time**.",
      primary: "Open location settings",
      skip: "Not now",
    },
    notifications: {
      title: "Turn on notifications",
      body: "Android shows a notification while SafeTrack is sharing your location. It also lets us tell you when help status changes.",
      primary: "Allow notifications",
      skip: "Not now",
      openSettings: "Open settings",
    },
    battery: {
      title: "Stop your phone from closing SafeTrack",
      body: "Xiaomi phones close apps in the background to save battery. That would stop your live location during an SOS. Change two settings:",
      steps: [
        "Tap **Open app settings**.",
        "Tap **Battery saver** and choose **No restrictions**.",
        "Go back, turn on **Autostart**.",
        "Optional: in Recents, long-press SafeTrack and tap the **lock** icon.",
      ],
      genericBody: "Some phones close apps in the background to save battery. That would stop your live location during an SOS.",
      genericSteps: ["Open app settings › Battery › **Unrestricted**."],
      primary: "Open app settings",
      confirm: "I've done this",
      skip: "Not now",
      doneLabel: "Battery restrictions are off",
    },
    guardian: {
      title: "Add your first guardian",
      body: "A guardian is someone you trust who gets your SOS alerts and live location on Telegram.",
      skip: "I'll do this later",
      finish: "Finish setup",
    },
    finishedToast: "Setup complete. You can review it any time in Settings › Safety check.",
    practice: {
      title: "Practise the SOS hold",
      body: "In an emergency you press and hold the SOS button for 1.5 seconds. Try it once now so your hand knows the feel.",
      safe: "This is practice. Nothing is sent to anyone.",
      label: "Practice: nothing was sent",
      caption: "Press and hold for 1.5 seconds",
      countdownBody: "In a real SOS you'd now have 5 seconds to cancel before your guardians are alerted.",
      again: "Practise again",
      done: "Nice. That's all it takes.",
      skip: "Skip",
    },
    guardianLinkBody: "Share this link with {name} so they get your SOS alerts and live location on Telegram.",
    saveFailed: "Couldn't save this guardian. Check your connection and try again.",
  },

  home: {
    greeting: "Hi, {firstName}",
    greetingFallback: "Hi there",
    greetingMorning: "Good morning",
    greetingAfternoon: "Good afternoon",
    greetingEvening: "Good evening",
    greetingNight: "Hi",
    guardians: "Guardians",
    settings: "Settings",
    sosCaption: "In danger? Press and hold to send an SOS",
    call112: "Call 112",
    viewSos: "View SOS status",
    refreshError: "Couldn't refresh. Pull down to try again.",
    share: {
      title: "Share live location",
      body: "Let guardians follow you until you arrive.",
      start: "Start sharing",
      startShort: "Start",
      activeTitle: "Sharing · until {time}",
      updated: "Updated {ago}",
      noUpdateYet: "Waiting for the first update",
      manage: "Manage",
      stop: "Stop",
      offlineHelper: "Needs internet to create a link.",
      sosActive: "SOS active. Your location is shared at high accuracy.",
    },
    guardiansCard: {
      title: "Guardians",
      summary_one: "{linked} of {total} guardian linked on Telegram",
      summary_other: "{linked} of {total} guardians linked on Telegram",
      empty: "Add someone who should get your SOS.",
      add: "Add guardian",
      addShort: "Add",
      view: "View guardians",
    },
  },

  sosButton: {
    label: "SOS",
    sub: "Hold 1.5 s",
    holding: "Keep holding…",
    hint: "Keep holding for 1.5 seconds to send an SOS.",
  },

  guardians: {
    list: {
      title: "Guardians",
      add: "Add",
      intro: "Add 2–3 people. Each one needs to open their Telegram link once to receive alerts.",
      addGuardian: "Add guardian",
      emptyTitle: "No guardians yet",
      emptyBody: "Your guardians get your SOS alert and live location on Telegram.",
      loadError: "Couldn't load your guardians.",
      cachedError: "Showing saved list. Couldn't refresh.",
      offlineHelper: "Connect to the internet to add a guardian.",
      limitHelper: "You can have up to 5 guardians.",
    },
    status: {
      linked: "Linked",
      waiting: "Waiting for Telegram",
    },
    add: {
      title: "Add guardian",
      nameLabel: "Name",
      namePlaceholder: "e.g. Amma, Ravi",
      phoneLabel: "Mobile number",
      phoneLabelOptional: "Mobile number (optional)",
      phoneHelper: "Used to text them if you have no internet during an SOS.",
      submit: "Save and get Telegram link",
      submitting: "Saving…",
      errors: {
        name: "Enter a name for this guardian.",
        phone: "Enter a valid 10-digit mobile number, or leave it empty.",
        duplicate: "{name} already has this number.",
      },
      noPhoneWarning: "Without a number, {name} can't get an SMS when you're offline.",
      saveAnyway: "Save anyway",
      addNumber: "Add number",
      discard: {
        title: "Discard this guardian?",
        confirm: "Discard",
        cancel: "Keep editing",
      },
    },
    detail: {
      remove: "Remove guardian",
      waiting: "**Waiting for {name}.** They need to open the link and tap **Start** in Telegram.",
      linked: "**Linked on Telegram.** {name} will get your SOS alerts.",
      step1: "Send {name} this link",
      step2: "Send a test alert",
      shareLink: "Share link",
      copyLink: "Copy link",
      linkCopied: "Link copied",
      sendTest: "Send test alert",
      sendingTest: "Sending…",
      testDisabledHelper: "Available after {name} links Telegram.",
      details: "Details",
      phoneLabel: "Mobile number",
      noPhone: "No number. Add one to enable SMS fallback",
      nowLinkedToast: "{name} is now linked.",
      testSent: "Test alert sent to {name} on Telegram at {time}. Ask them to confirm they got it.",
      testFailed: "Couldn't reach {name} on Telegram. Ask them to open the link again and tap Start.",
      shareAgain: "Share link again",
      testRateLimited: "Please wait a minute before sending another test.",
      removeDialog: {
        title: "Remove {name}?",
        body: "{name} will stop getting your SOS alerts and live location.",
        lastLinked: "You'll have no linked guardians.",
        confirm: "Remove",
        cancel: "Cancel",
      },
      removeBlocked: "You can't remove guardians during an active SOS.",
    notFound: "This guardian isn't on your list any more.",
    title: "Guardian",
    linkedAs: "Linked to **{telegramName}** on Telegram.",
    linkedSince: "Linked {ago}",
    linkExpires: "Link works until {time} and can be used once.",
    linkExpired: "This link has expired. Create a new one and send it again.",
    noLink: "If {name} changes phone or Telegram account, send a new link.",
    newLink: "New link",
    newLinkReady: "New link ready. The old one no longer works.",
    newLinkFailed: "Couldn't create a new link. Please try again.",
    shareTitle: "SafeTrack guardian link",
    testSentToast: "Test alert sent",
    removedToast: "Guardian removed",
    removeFailed: "Couldn't remove this guardian. Please try again.",
    testFailedGeneric: "Couldn't send the test alert. Please try again.",
    linkSection: "Telegram link",
      alreadyRemoved: "This guardian was already removed.",
      shareMessage:
        "Hi {guardianName}, I've added you as my emergency guardian on SafeTrack.\nPlease open this link and tap Start so you get my SOS alerts on Telegram:\n{telegramLink}",
    },
  },

  share: {
    title: "Share live location",
    explainer: "Anyone with the link can see your live location until it ends. Send it only to people you trust.",
    durationLabel: "How long",
    durations: {
      m30: "30 min",
      h1: "1 hour",
      h2: "2 hours",
      h4: "4 hours",
    },
    endsAt: "Ends at {time}",
    start: "Start sharing",
    starting: "Starting…",
    message: "I'm sharing my live location with you until {time}: {url}\n— sent from SafeTrack",
    activeTitle: "Sharing your live location",
    activeUntil: "Until {time} · {minutes} min left",
    lastUpdate: "Last update sent {seconds} s ago · ±{accuracy} m",
    lastUpdateNoAcc: "Last update sent {seconds} s ago",
    stale: "No update for {minutes} min. Check the Safety check.",
    shareAgain: "Share link again",
    copyLink: "Copy link",
    linkCopied: "Link copied",
    stop: "Stop sharing",
    stopDialog: {
      title: "Stop sharing your location?",
      body: "The link will stop working for everyone.",
      confirm: "Stop sharing",
      cancel: "Keep sharing",
    },
    stoppedToast: "Sharing stopped.",
    stoppedOfflineToast: "Sharing stopped on this phone. The link will close when you're back online.",
    offline: "Connect to the internet to create a sharing link.",
    backgroundWarning: "Sharing stops when your screen locks. Turn on **Allow all the time**.",
    startFailed: "Couldn't start sharing. Please try again.",
    lastEnded: "Your last share ended at {time}.",
    sosActive: "SOS active. Your location is shared at high accuracy.",
    heroTitle: "Share your live location until {time}",
    whoTitle: "Who can see it",
    whoBody: "Anyone you send the link to, until it ends. Your guardians don't get it automatically.",
    liveNow: "Live now",
    minutesLeft: "{minutes} min left",
    shareTitle: "SafeTrack live location",
    stopDisabledSos: "You can stop sharing after your SOS ends.",
  },

  sos: {
    chip: "SOS",
    countdown: {
      title: "Sending SOS in {n}",
      sending: "Sending…",
      body: "The response team and your linked guardians will be alerted with your live location.",
      cancel: "Cancel, I'm OK",
      cancelling: "Cancelling…",
      trust: "Sending even if you lose signal or close the app.",
      cancelOffline:
        "Cancelling… You're offline, so we'll cancel as soon as your phone reconnects. If the alert goes out first, mark yourself safe.",
      gettingLocation: "Getting your location…",
      sendingNotConfirmed: "Sending alert… not confirmed yet",
      sendingRestore: "Sending your SOS…",
    },
    status: {
      ACTIVE: {
        title: "SOS sent",
        subtitle: "Waiting for a responder to acknowledge.",
      },
      ACKNOWLEDGED: {
        title: "Help is aware",
        subtitle: "A responder has seen your alert and is coordinating help.",
      },
      EN_ROUTE: {
        title: "Help is on the way",
        subtitle: "A responder is heading to your location. Keep your phone with you.",
      },
      PENDING: {
        title: "Sending SOS",
        subtitle: "Your guardians and the response team will be alerted with your live location.",
      },
      RESOLVED: {
        title: "Your SOS is resolved",
        subtitle: "Your live location link has stopped.",
      },
      CANCELLED: {
        title: "SOS cancelled",
        subtitle: "No alert was sent.",
      },
    },
    since: "Since {time} · {elapsed}",
    sinceTime: "Since {time}",
    teamAlerted: "Response team alerted",
    // Truthful reach line: only what the server confirmed.
    reach: {
      sent_one: "Alert sent to {n} of {m} guardian on Telegram.",
      sent_other: "Alert sent to {n} of {m} guardians on Telegram.",
      sending: "Sending to your guardians on Telegram…",
      noneLinked: "No guardian is on Telegram yet, so only the response team has your SOS.",
      noGuardians: "You have no guardians yet, so only the response team has your SOS.",
      failed: "Couldn't reach your guardians on Telegram. Text them by SMS.",
    },
    callGuardian: "Call {name}",
    callGuardianA11y: "Call your guardian {name}",
    stale: "Status may be out of date because you're offline. Your alert was already sent.",
    staleRestore: "Status may be out of date because you're offline.",
    notReached: "Not reached server for {minutes} min · retrying",
    timeline: {
      sent: "Alert sent",
      acknowledged: "Responder acknowledged",
      enRoute: "Help on the way",
      resolved: "Resolved",
      note: "Responder: {note}",
      waitingFor: "{label} · waiting…",
      cancelled: "Cancelled",
      markedSafe: "You marked yourself safe",
      title: "What's happening",
    },
    delivery: {
      title: "Guardians · via Telegram",
      delivered: "Delivered",
      failed: "Couldn't reach",
      notLinked: "Not linked",
      sending: "Sending…",
      sms: "Text guardians by SMS",
      smsShort: "Text guardians",
      fallback: "Guardians alerted on Telegram",
      empty: "No guardians linked. The response team still gets your SOS.",
    },
    location: {
      ok: "Sharing your location every few seconds · last sent {seconds} s ago",
      stale: "Location not sent for {seconds} s. Trying again.",
      waiting: "Waiting for your first location…",
    },
    actions: {
      call112: "Call 112",
      imSafe: "I'm safe",
    },
    endDialog: {
      title: "End your SOS?",
      body: "The response team and your linked guardians will be told you're safe, and your live location link will stop.",
      keep: "Keep SOS on",
      confirm: "End SOS, I'm safe",
    },
    endOffline: "We'll tell everyone you're safe as soon as you're back online.",
    markedSafe: "Marked safe. Guardians will be told.",
    cancelledLocal: "Cancelled. No one was alerted.",
    offline: {
      title: "Text your guardians",
      body: "Your SOS couldn't reach SafeTrack. Send this SMS now. We'll keep trying to send your alert online.",
      openSms_one: "Open SMS to {n} guardian",
      openSms_other: "Open SMS to {n} guardians",
      previewTitle: "Message",
      call112: "Call 112",
      waiting: "Online alert: waiting for connection…",
      sentOpening: "Online alert sent. Opening status…",
      sentAcked: "Online alert sent. The response team has it.",
      backHome: "Back to home",
      noPhones: "None of your guardians has a mobile number saved. Call 112 or a trusted person now.",
      noSms: "Your phone can't send SMS from this app.",
      returned: "SMS sent? If not, tap the button again.",
      smsBody:
        "SOS - {firstName} needs help! Location: https://maps.google.com/?q={lat},{lng} (±{acc} m) {time} Battery {battery}%. Call: {phone}. Emergency: 112",
      smsBodyNoLocation:
        "SOS - {firstName} needs help! Location unavailable {time} Battery {battery}%. Call: {phone}. Emergency: 112",
    },
    resolved: {
      cancelled: { title: "SOS cancelled", body: "No alert was sent." },
      safe: {
        title: "You marked yourself safe",
        body: "The response team has been told you're safe. Your live location link has stopped.",
      },
      late: {
        title: "SOS ended",
        body: "Your alert had already gone out, so we told the response team you're safe.",
      },
      resolved: {
        title: "Your SOS is resolved",
        body: "{outcome} Your live location link has stopped.",
      },
      timelineTitle: "What happened",
      guardiansTold: "Your linked guardians are being told on Telegram.",
      backHome: "Back to home",
    },
    // Human outcome sentences for the resolved screen. Never the raw enum.
    outcome: {
      SAFE: "You were marked safe.",
      ASSISTED: "A responder helped you.",
      FALSE_ALARM: "The response team closed it as a false alarm.",
      ESCALATED_112: "The response team handed it over to 112.",
      unknown: "The response team closed your SOS.",
    },
  },

  // Safety status bar. Exact text per status key.
  status: {
    SOS_PENDING: "Sending SOS in {n}…",
    SOS_ACTIVE: "SOS active · {statusTitle}",
    SOS_UNDELIVERED: "SOS not yet delivered online · Retrying",
    homeSosActive: "SOS active · {statusLabel}. Tap to view",
    problem: {
      locationOff: "Location is off for SafeTrack",
      gpsOff: "Phone location (GPS) is off",
      sessionExpired: "Session expired. Log in again",
      noGuardians: "No guardians linked yet",
      backgroundOff: "Background location is off",
      notificationsOff: "Notifications are off",
      battery: "Battery restrictions may stop tracking",
      foregroundOnly: "Location only works while the app is open",
      preciseOff: "Precise location is off",
    },
    OFFLINE: "Offline · {n} updates waiting",
    OFFLINE_EMPTY: "Offline · SOS will use SMS",
    SHARING: "Sharing live location · until {time}",
    READY_one: "Ready · {n} guardian linked",
    READY_other: "Ready · {n} guardians linked",
  },

  banners: {
    offline: "You're offline",
    offlinePending_one: "You're offline · {n} update waiting to send",
    offlinePending_other: "You're offline · {n} updates waiting to send",
  },

  settings: {
    title: "Settings",
    sections: {
      profile: "Profile",
      safety: "Safety",
      privacy: "Privacy",
      about: "About",
      account: "Account",
    },
    name: "Name",
    phone: "Mobile number",
    phoneCaption: "Contact support to change your number.",
    safetyCheck: "Safety check",
    guardians: "Guardians",
    permissions: "Permissions",
    privacyRow: "What we share and when",
    footer: "SafeTrack · version {version}",
    version: "Version {version} ({build})",
    server: "Server: {host}",
    logOut: "Log out",
    logOutDialog: {
      title: "Log out of SafeTrack?",
      body: "Your guardians won't get alerts from this phone until you log in again.",
      sharing: "This also stops sharing your location.",
      confirm: "Log out",
      cancel: "Cancel",
    },
    logOutBlocked: "You can't log out during an active SOS. Mark yourself safe first.",
    profileFallback: "SafeTrack user",
    noPhone: "No mobile number",
    safetyCheckRow: "GPS, battery and connection",
    guardiansRow: "Who gets your SOS alerts",
    versionShort: "Version {version}",
    app: "App",
  },

  privacy: {
    title: "Privacy",
    summary: {
      when: "Only while you share or during an SOS",
      who: "People you choose and the response team",
      howLong: "Deleted after 30 days, or 90 after an SOS",
    },
    whenTitle: "When your location is sent",
    whenBody:
      "Only while you share your live location or during an SOS. When neither is on, SafeTrack does not collect your location.",
    whoTitle: "Who can see it",
    whoBody:
      "People you send a sharing link to, your guardians during an SOS, and the SafeTrack response team during an SOS.",
    expireTitle: "Links expire",
    expireBody: "Sharing links stop working when they expire, when you stop sharing, or when your SOS is resolved.",
    dataTitle: "Your data",
    retentionTitle: "How long we keep it",
    retentionBody:
      "Routine location points are deleted after 30 days. Points recorded during an SOS are kept for 90 days after the SOS is closed, then deleted. Location that hasn't been sent yet stays on your phone for at most 48 hours.",
    dataBody:
      "Your password is stored encrypted. All data travels over a secure connection (HTTPS). SafeTrack's data on your phone is never included in phone backups or transfers.",
  },

  health: {
    title: "Safety check",
    refresh: "Run checks again",
    summaryReady: "Everything is ready",
    summaryProblems_one: "{n} thing needs attention",
    summaryProblems_other: "{n} things need attention",
    summarySos: "SOS active",
    copyDiagnostics: "Copy diagnostics",
    diagnosticsCopied: "Diagnostics copied",
    runAgain: "Run checks again",
    checking: "Checking…",
    confirmedByYou: "Confirmed by you",
    devOnly: "Developer build",
    rows: {
      server: {
        label: "Server",
        ok: "Reachable · {ms} ms",
        okNoLatency: "Reachable",
        problem: "Can't reach server",
        fix: "Try again",
      },
      // The phone number is always masked ("+91 98•••• 1122"), as in Settings.
      account: {
        label: "Account",
        ok: "Signed in as {phone}",
        okNoPhone: "Signed in",
        signedOut: "Signed out",
        problem: "Session expired",
        fix: "Log in",
      },
      location: {
        label: "Location permission",
        ok: "Precise · Allow all the time",
        precise: "Precise",
        whileUsing: "While using only",
        approximate: "Approximate",
        off: "Off",
        fix: "Open settings",
      },
      background: { label: "Background location", ok: "Allow all the time", problem: "While using only", fix: "Open settings" },
      gps: { label: "Location services (GPS)", ok: "On", problem: "Phone location is off", fix: "Turn on" },
      notifications: { label: "Notifications", ok: "On", problem: "Off", fix: "Open settings" },
      battery: {
        label: "Battery optimisation",
        ok: "No restrictions",
        confirmed: "Confirmed by you",
        problem: "Restricted · Android may stop SafeTrack",
        fix: "Fix",
      },
      tracking: {
        label: "Background tracking service",
        runningSharing: "Running (Sharing)",
        runningSos: "Running (SOS)",
        off: "Off · not needed now",
        problem: "Should be running but isn't",
        fix: "Restart tracking",
      },
      lastFix: { label: "Last location fix", ok: "{seconds} s ago · ±{accuracy} m", problem: "More than 2 min ago", none: "No fix yet" },
      lastUpload: { label: "Last successful upload", ok: "{time}", problem: "More than 2 min ago while sharing", none: "Nothing sent yet", fix: "Send now" },
      queue: {
        label: "Pending queue",
        ok: "0 waiting",
        problem_one: "{n} update waiting to send",
        problem_other: "{n} updates waiting to send",
        fix: "Send now",
      },
      guardians: {
        label: "Guardians",
        ok: "{linked} of {total} linked",
        problem: "No linked guardians",
        none: "None added",
        fix: "Open",
      },
      phoneBattery: { label: "Phone battery", ok: "{battery} %", low: "{battery} % · charge soon", unknown: "Unknown" },
      app: { label: "App", value: "v{version} ({build}) · {apiHost}", valueRelease: "Version {version}", valueDev: "Version {version} · {apiHost}" },
    },
    // Overall status from diagnostics (Home / Safety check localise further by key).
    overall: {
      sosSending: "Sending SOS…",
      sosActive: "SOS active",
      offline: "Can't reach server",
      locationProblem: "Location access problem",
      attention: "Needs attention",
      sharing: "Sharing live location",
      ready: "Everything is ready",
    },
    batterySheet: {
      title: "Stop your phone from closing SafeTrack",
    },
  },

  // PermissionCard copy, keyed by kind.
  permissionCard: {
    location: { title: "Location is off for SafeTrack", body: "SOS and sharing need your location.", action: "Turn on" },
    background: {
      title: "Background location is off",
      body: "Sharing stops when your screen locks. Turn on **Allow all the time**.",
      action: "Fix",
    },
    notifications: { title: "Notifications are off", body: "You won't see sharing or help status updates.", action: "Turn on" },
    battery: { title: "Battery restrictions may stop tracking", body: "Your phone may close SafeTrack in the background.", action: "Fix" },
    gps: { title: "Phone location (GPS) is off", body: "Turn on location so guardians can see where you are.", action: "Turn on" },
    precise: { title: "Precise location is off", body: "Guardians would only see an area of about 3 km.", action: "Fix" },
  },

  // Android notifications.
  notifications: {
    channels: {
      protect: "Protection",
      sos: "SOS status",
      alerts: "Tracking alerts",
      tracking: "Location sharing",
      safety: "Safety warnings",
      quickSos: "Quick SOS",
    },
    fgs: {
      sharingTitle: "Sharing your live location",
      sharingBody: "Your link is active until {time}. Tap to open SafeTrack.",
      sosPendingTitle: "Sending SOS…",
      sosPendingBody: "Tap to cancel if you're OK.",
      sosActiveTitle: "SOS active — sharing your location",
      sosActiveBody: "Your guardians have been alerted. Tap to see help status.",
      // The FGS text is fixed when the service starts, so it must be true in every SOS phase.
      sharingServiceBody: "Your guardians can see where you are. Open SafeTrack to stop.",
      sosServiceTitle: "SOS · sharing your live location",
      sosServiceBody: "Open SafeTrack to see your SOS status.",
    },
    local: {
      shareExpiredTitle: "Location sharing ended",
      shareExpiredBody: "Your link to {time} has expired.",
      permissionRevokedTitle: "SafeTrack can't get your location",
      permissionRevokedBody: "Location access was turned off. Tap to fix it.",
      offlineTitle: "You're offline",
      offlineBody: "{n} location updates are saved and will be sent when you reconnect.",
      sosQueuedTitle: "SOS not delivered online yet",
      sosQueuedBody: "We'll keep trying. Tap to text your guardians.",
      sosSentTitle: "SOS sent",
      sosSentBody: "Your guardians have been alerted. Waiting for a responder to acknowledge.",
      sosClosedTitle: "Your SOS is resolved",
      sosClosedBody: "Your live location link has stopped.",
      ackTitle: "Help is aware",
      ackBody: "A responder has seen your alert and is coordinating help.",
      enRouteTitle: "Help is on the way",
      enRouteBody: "A responder is heading to your location. Keep your phone with you.",
      noInternetSmsTitle: "No internet. Tap to send SOS by SMS",
      noInternetSmsBody: "We'll keep trying to send your alert online.",
      trackingStoppedTitle: "Live location stopped",
      trackingStoppedBody: "SafeTrack stopped sending your location. Tap to restart it.",
      signedOutTitle: "You're signed out",
      signedOutBody: "SafeTrack can't send your location. Tap to log in again.",
      startTrackingTitle: "Tap to start live tracking",
      startTrackingBody: "Your SOS was sent. Open SafeTrack to share your live location.",
    },
    quickSos: {
      title: "SafeTrack is ready",
      body: "Tap SOS to alert your guardians. You'll have 5 seconds to cancel.",
      actionSos: "SOS",
      actionOpen: "Open",
      actionCancel: "Cancel",
      pendingTitle: "Sending SOS in 5 s",
      activeTitle: "SOS active",
    },
    // "ready", never "protected". The ongoing notification on the lock screen.
    protect: {
      readyTitle: "SafeTrack is ready",
      body: "Tap SOS to alert your guardians. You'll have 5 seconds to cancel.",
      sharingTitle: "Sharing your live location",
      sharingBody: "Your link is active until {time}. Tap SOS if you need help.",
      sosAction: "SOS",
      cancelAction: "Cancel",
      openAction: "Open",
      // During the cancel window nothing says "sent" or "active".
      sosTriggeredTitle: "Sending SOS…",
      sosCountdownBody: "Tap Cancel if you're OK.",
      // Only once the server has the SOS and the cancel window is over.
      sosActiveTitle: "SOS active · sharing your location",
      sosActiveBody: "Tap to see help status.",
      cancellingTitle: "Cancelling your SOS…",
      cancellingBody: "We'll confirm as soon as the server has it.",
    },
    // Channel descriptions shown in Android settings (names are in `channels`).
    channelDescriptions: {
      protect: "Shows that SafeTrack is ready, with an SOS shortcut.",
      sos: "SOS status, help updates and the SMS fallback.",
      alerts: "Location stopped, signed out, or a share link ended.",
    },
    // Copy for notifications/local.ts. {placeholders} are filled by notifyLocal.
    localCopy: {
      sosSentTitle: "SOS sent",
      sosSentBody: "The response team has your alert. Waiting for a responder.",
      ackTitle: "Help is aware",
      ackBody: "A responder has seen your alert and is coordinating help.",
      sosClosedTitle: "Your SOS is resolved",
      sosClosedBody: "Outcome: {outcome}. Your live location link has stopped.",
      sosClosedBodyNoOutcome: "Your live location link has stopped.",
      noInternetSmsTitle: "SOS not delivered online yet",
      noInternetSmsBody: "We'll keep trying. Tap to text your guardians.",
      trackingStoppedTitle: "SafeTrack can't get your location",
      trackingStoppedBody: "Location access was turned off. Tap to fix it.",
      signedOutTitle: "You're signed out",
      signedOutBody: "SafeTrack can't upload your location. Tap to sign in again.",
      shareExpiredTitle: "Location sharing ended",
      shareExpiredBody: "Your link to {until} has expired.",
      shareExpiredBodyNoTime: "Your live location link has expired.",
    },
  },

  // Relative time / units (used by i18n/format.ts).
  time: {
    secondsAgo: "{n} s ago",
    minutesAgo: "{n} min ago",
    hoursAgo: "{n} h ago",
    justNow: "just now",
    elapsedSeconds: "{n} s",
    elapsedMinutes: "{n} min",
    elapsedHours: "{h} h {m} min",
    minutes: "{n} min",
    hour_one: "{n} hour",
    hour_other: "{n} hours",
  },

  // Safety check screen layout (the `health` section is owned by the diagnostics lane).
  safetyCheck: {
    needsAttention: "Needs attention",
    allChecks: "All checks",
    hide: "Hide",
    okGroup_one: "Everything else is OK ({n})",
    okGroup_other: "Everything else is OK ({n})",
    allOk_one: "{n} check passed",
    allOk_other: "All {n} checks passed",
    lastRun: "Checked at {time}",
  },

  // Dev-only gallery screen (not shipped to users; kept here so components stay string-free).
  gallery: {
    title: "UI gallery",
    sections: {
      type: "Typography",
      buttons: "Buttons",
      fields: "Fields",
      status: "Safety status",
      sos: "SOS hold button",
      countdown: "Countdown",
      timeline: "Status timeline",
      delivery: "Guardian delivery",
      cards: "Cards",
      rows: "Rows and chips",
      banners: "Banners",
      states: "Empty, error, loading",
      onboarding: "Onboarding",
      overlays: "Sheet, dialog, toast",
    },
    triggered: "SOS triggered (gallery: nothing was sent)",
    openSheet: "Open sheet",
    openDialog: "Open confirm dialog",
    showToast: "Show toast",
    resetCountdown: "Restart countdown",
    sampleName: "Priya",
    sampleGuardian1: "Amma",
    sampleGuardian2: "Ravi",
    sampleGuardian3: "Meera",
  },

  // Mobile-SOS: truthful SOS states, automatic SMS fallback, session escape hatch (appended keys only).
  sosFlow: {
    sms: {
      body: "SOS - {firstName} needs help! Last location ({age}): https://maps.google.com/?q={lat},{lng} (±{acc} m).{battery}{call} Emergency: 112",
      bodyNoLocation: "SOS - {firstName} needs help! Location unavailable.{battery}{call} Emergency: 112",
      battery: " Battery {n}%.",
      call: " Call: {phone}.",
      someone: "A SafeTrack user",
    },
    notSentYet: "Not sent yet",
    notSentBody: "Your SOS hasn't reached SafeTrack yet. We keep retrying. Text your guardians now.",
    retrying: "Not sent yet · retrying",
    fallback: {
      title: {
        OFFLINE: "No internet",
        NO_ACK: "Not sent yet",
        REJECTED: "SafeTrack couldn't take your SOS",
        AUTH: "You're signed out",
        NO_GUARDIANS: "No guardian is on Telegram",
        ENQUEUE_FAILED: "Couldn't save your SOS",
      },
      body: {
        OFFLINE: "Your SOS couldn't reach SafeTrack. Send this SMS now. We'll keep trying to send your alert online.",
        NO_ACK: "Your SOS hasn't reached SafeTrack yet. Send this SMS now. We'll keep trying online.",
        REJECTED: "SafeTrack refused the online alert. Send this SMS now, and call 112 if you are in danger.",
        AUTH: "Your login has expired, so the online alert can't be sent. Send this SMS now. Log in again later to resume online alerts.",
        NO_GUARDIANS: "None of your guardians can get Telegram alerts. The response team has your SOS. Text your guardians too.",
        ENQUEUE_FAILED: "Your phone couldn't save the alert. Send this SMS now, and call 112 if you are in danger.",
      },
      heading: "Text your guardians",
      viewStatus: "View SOS status",
      cancel: "Cancel SOS, I'm OK",
    },
    signedOutBanner: "You're signed out, so online alerts are paused. Text your guardians by SMS.",
    logIn: "Log in",
    cancelPending: "Cancelling… we'll confirm as soon as SafeTrack has it.",
    loginEscape: {
      title: "In danger?",
      body: "You don't need to log in to get help.",
      sms: "Text my guardians",
      call112: "Call 112",
      noPhones: "No guardian numbers are saved on this phone. Call 112.",
      noSms: "This phone can't send SMS from the app. Call 112.",
    },
    announce: {
      QUEUED: "Emergency SOS triggered. Countdown in progress.",
      PENDING: "Emergency SOS triggered. Countdown in progress.",
      ACTIVE: "Emergency SOS active. Alerting your guardians.",
      ACKNOWLEDGED: "Emergency response team acknowledged your SOS.",
      EN_ROUTE: "Emergency responder is on the way.",
      RESOLVED: "Emergency SOS resolved. You are marked safe.",
      CANCELLED: "Emergency SOS cancelled.",
      CANCELLED_LOCAL: "Emergency SOS cancelled.",
      CANCEL_QUEUED: "Cancelling your SOS.",
      notSent: "Your SOS has not been sent yet. Text your guardians by SMS.",
    },
  },
} as const;

export type Strings = typeof strings;

// ───────────────────────────────── t ─────────────────────────────────

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? `${P}${K}`
    : T[K] extends readonly unknown[]
      ? never
      : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every valid dotted key, e.g. "sos.countdown.title". */
export type StringKey = Leaves<Strings>;
/** Keys that have `_one` / `_other` variants, without the suffix (for tn). */
export type PluralKey = StringKey extends infer K ? (K extends `${infer B}_other` ? B : never) : never;
export type Vars = Record<string, string | number | null | undefined>;

/** Replace `{name}` placeholders. Unknown placeholders are left visible so they are caught in review. */
export function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => {
    const v = vars[k];
    return v === undefined || v === null ? m : String(v);
  });
}

function lookup(path: string): string {
  let node: unknown = strings;
  for (const part of path.split(".")) {
    if (node && typeof node === "object" && part in (node as object)) node = (node as Record<string, unknown>)[part];
    else return path; // missing key: show the key (visible in review), never crash
  }
  return typeof node === "string" ? node : path;
}

/** Translate a dotted key with optional `{var}` interpolation. */
export function t(path: StringKey, vars?: Vars): string {
  return interpolate(lookup(path), vars);
}

/** Plural-aware t: picks `<key>_one` when count === 1, else `<key>_other`. `{n}` = count unless given. */
export function tn(path: PluralKey, count: number, vars?: Vars): string {
  const key = `${path}_${count === 1 ? "one" : "other"}`;
  return interpolate(lookup(key), { n: count, ...vars });
}
