namespace MochiPaw.GameBarWidget
{
    internal enum OverlayPresentationMode
    {
        /// <summary>Game Bar is not showing the widget; rendering is paused.</summary>
        Hidden,

        /// <summary>
        /// The desktop app has not enabled the overlay, so the widget shows the
        /// pet on its own instead of an empty panel.
        /// </summary>
        Preview,

        /// <summary>The desktop app enabled the overlay and its game is in the foreground.</summary>
        FollowingGame,

        /// <summary>The desktop app enabled the overlay but its game is not in the foreground.</summary>
        WaitingForGame,
    }

    internal static class OverlayPresentation
    {
        public static OverlayPresentationMode Resolve(bool overlayEnabled, bool targetActive, bool widgetVisible)
        {
            if (!widgetVisible) return OverlayPresentationMode.Hidden;
            if (!overlayEnabled) return OverlayPresentationMode.Preview;
            return targetActive
                ? OverlayPresentationMode.FollowingGame
                : OverlayPresentationMode.WaitingForGame;
        }

        public static bool ShouldRender(OverlayPresentationMode mode)
        {
            return mode == OverlayPresentationMode.Preview ||
                mode == OverlayPresentationMode.FollowingGame;
        }
    }
}
