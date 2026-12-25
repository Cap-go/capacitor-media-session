package com.capgo.mediasession;

import static org.junit.Assert.assertEquals;

import android.support.v4.media.session.PlaybackStateCompat;
import android.view.KeyEvent;
import org.junit.Test;

public class MediaSessionServiceTest {

    @Test
    public void playButtonActionMapsToPlayKey() {
        assertEquals(KeyEvent.KEYCODE_MEDIA_PLAY, PlaybackStateCompat.toKeyCode(MediaSessionService.PLAY_BUTTON_ACTION));
    }

    @Test
    public void pauseButtonActionMapsToPauseKey() {
        assertEquals(KeyEvent.KEYCODE_MEDIA_PAUSE, PlaybackStateCompat.toKeyCode(MediaSessionService.PAUSE_BUTTON_ACTION));
    }
}
