using Xunit;

namespace MochiPaw.GameBarWidget.Tests
{
    public class OverlayPresentationTests
    {
        [Theory]
        [InlineData(false, false)]
        [InlineData(false, true)]
        [InlineData(true, false)]
        [InlineData(true, true)]
        public void HiddenWidget_IsHiddenAndDoesNotRender(bool overlayEnabled, bool sessionActive)
        {
            var mode = OverlayPresentation.Resolve(overlayEnabled, sessionActive, widgetVisible: false);

            Assert.Equal(OverlayPresentationMode.Hidden, mode);
            Assert.False(OverlayPresentation.ShouldRender(mode));
            Assert.False(OverlayPresentation.CanReportFrames(mode, true, true));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void VisibleWidget_WithoutDesktopOverlay_ShowsPreview(bool sessionActive)
        {
            // A stale "active" flag must not matter once the desktop app has disabled the overlay.
            var mode = OverlayPresentation.Resolve(overlayEnabled: false, sessionActive, widgetVisible: true);

            Assert.Equal(OverlayPresentationMode.Preview, mode);
            Assert.False(OverlayPresentation.CanReportFrames(mode, true, true));
            Assert.True(OverlayPresentation.ShouldRender(mode));
        }

        [Fact]
        public void VisibleWidget_WithActiveDesktopSession_ShowsOverlay()
        {
            var mode = OverlayPresentation.Resolve(overlayEnabled: true, sessionActive: true, widgetVisible: true);

            Assert.Equal(OverlayPresentationMode.DesktopOverlay, mode);
            Assert.False(OverlayPresentation.CanReportFrames(mode, false, true));
            Assert.False(OverlayPresentation.CanReportFrames(mode, true, false));
            Assert.True(OverlayPresentation.CanReportFrames(mode, true, true));
            Assert.True(OverlayPresentation.ShouldRender(mode));
        }

        [Fact]
        public void VisibleWidget_WithInactiveDesktopSession_PausesRendering()
        {
            var mode = OverlayPresentation.Resolve(overlayEnabled: true, sessionActive: false, widgetVisible: true);

            Assert.Equal(OverlayPresentationMode.Paused, mode);
            Assert.False(OverlayPresentation.ShouldRender(mode));
            Assert.False(OverlayPresentation.CanReportFrames(mode, true, true));
        }
    }
}
