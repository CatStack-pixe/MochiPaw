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
        public void HiddenWidget_IsHiddenAndDoesNotRender(bool overlayEnabled, bool targetActive)
        {
            var mode = OverlayPresentation.Resolve(overlayEnabled, targetActive, widgetVisible: false);

            Assert.Equal(OverlayPresentationMode.Hidden, mode);
            Assert.False(OverlayPresentation.ShouldRender(mode));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void VisibleWidget_WithoutDesktopOverlay_ShowsPreview(bool targetActive)
        {
            // A stale "active" flag must not matter once the desktop app has disabled the overlay.
            var mode = OverlayPresentation.Resolve(overlayEnabled: false, targetActive, widgetVisible: true);

            Assert.Equal(OverlayPresentationMode.Preview, mode);
            Assert.True(OverlayPresentation.ShouldRender(mode));
        }

        [Fact]
        public void VisibleWidget_WithDesktopOverlayAndForegroundGame_FollowsGame()
        {
            var mode = OverlayPresentation.Resolve(overlayEnabled: true, targetActive: true, widgetVisible: true);

            Assert.Equal(OverlayPresentationMode.FollowingGame, mode);
            Assert.True(OverlayPresentation.ShouldRender(mode));
        }

        [Fact]
        public void VisibleWidget_WithDesktopOverlayAndBackgroundGame_WaitsWithoutRendering()
        {
            var mode = OverlayPresentation.Resolve(overlayEnabled: true, targetActive: false, widgetVisible: true);

            Assert.Equal(OverlayPresentationMode.WaitingForGame, mode);
            Assert.False(OverlayPresentation.ShouldRender(mode));
        }
    }
}
