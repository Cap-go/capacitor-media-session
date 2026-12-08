package com.capgo.mediasession;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import com.getcapacitor.JSObject;
import org.junit.Test;

public class MediaMetadataStateTest {

    @Test
    public void replaceFromCall_clearsMissingFields() {
        MediaMetadataState state = new MediaMetadataState();
        JSObject first = new JSObject();
        first.put("title", "Episode 1");
        first.put("artist", "Podcast");
        state.replaceFromCall(first);

        assertEquals("Episode 1", state.getTitle());
        assertEquals("Podcast", state.getArtist());

        state.replaceFromCall(new JSObject());

        assertEquals("", state.getTitle());
        assertEquals("", state.getArtist());
        assertEquals("", state.getAlbum());
        assertNull(state.getArtwork());
    }

    @Test
    public void replaceFromCall_keepsPlaybackFieldsUntouchedOutsideThisClass() {
        MediaMetadataState state = new MediaMetadataState();
        JSObject update = new JSObject();
        update.put("title", "Song");
        state.replaceFromCall(update);
        assertEquals("Song", state.getTitle());
        assertEquals("", state.getArtist());
    }
}
