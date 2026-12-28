using System;
using System.Globalization;
using Windows.Foundation;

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

        public static string PhysicalBounds(Rect bounds, double viewWidth, double pixelsPerViewPixel)
        {
            if (!(bounds.Width > 0 && bounds.Height > 0 && viewWidth > 0 && pixelsPerViewPixel > 0))
                return null;

            // Game Bar documents WindowBounds as display coordinates without
            // specifying units. Compare against the laid-out XAML width so a
            // host already reporting physical pixels isn't scaled twice.
            var scale = Math.Abs(bounds.Width - viewWidth * pixelsPerViewPixel) <
                Math.Abs(bounds.Width - viewWidth) ? 1.0 : pixelsPerViewPixel;
            var x = Math.Round(bounds.X * scale);
            var y = Math.Round(bounds.Y * scale);
            var width = Math.Round(bounds.Width * scale);
            var height = Math.Round(bounds.Height * scale);
            if (!(x >= Int32.MinValue && x <= Int32.MaxValue &&
                y >= Int32.MinValue && y <= Int32.MaxValue &&
                width >= 1 && width <= Int32.MaxValue &&
                height >= 1 && height <= Int32.MaxValue)) return null;

            return String.Format(CultureInfo.InvariantCulture,
                "{{\"x\":{0},\"y\":{1},\"width\":{2},\"height\":{3}}}", (int)x, (int)y, (int)width, (int)height);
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
