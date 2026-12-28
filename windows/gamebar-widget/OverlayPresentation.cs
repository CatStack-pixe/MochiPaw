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

        /// <summary>The desktop pet is available for Game Bar to render.</summary>
        DesktopOverlay,

        /// <summary>The desktop pet is hidden or unavailable in Game Bar.</summary>
        Paused,
    }

    internal static class OverlayPresentation
    {
        public static OverlayPresentationMode Resolve(bool overlayEnabled, bool sessionActive, bool widgetVisible)
        {
            if (!widgetVisible) return OverlayPresentationMode.Hidden;
            if (!overlayEnabled) return OverlayPresentationMode.Preview;
            return sessionActive
                ? OverlayPresentationMode.DesktopOverlay
                : OverlayPresentationMode.Paused;
        }

        public static bool CanReportFrames(OverlayPresentationMode mode, bool live2DReady, bool modelLoaded)
        {
            return mode == OverlayPresentationMode.DesktopOverlay && live2DReady && modelLoaded;
        }

        public static bool ShouldRender(OverlayPresentationMode mode)
        {
            return mode == OverlayPresentationMode.Preview ||
                mode == OverlayPresentationMode.DesktopOverlay;
        }
    }
}
