package com.capgo.mediasession;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;

public class MediaMetadataStateTest {

    @Test
    public void replaceFromCall_clearsMissingFields() throws Exception {
        MediaMetadataState state = new MediaMetadataState();
        JSONObject first = new JSONObject();
        first.put("title", "Episode 1");
        first.put("artist", "Podcast");
        state.replaceFromJson(first);

        assertEquals("Episode 1", state.getTitle());
        assertEquals("Podcast", state.getArtist());

        state.replaceFromJson(new JSONObject());

        assertEquals("", state.getTitle());
        assertEquals("", state.getArtist());
        assertEquals("", state.getAlbum());
        assertNull(state.getArtwork());
    }

    @Test
    public void replaceFromCall_keepsPlaybackFieldsUntouchedOutsideThisClass() throws Exception {
        MediaMetadataState state = new MediaMetadataState();
        JSONObject update = new JSONObject();
        update.put("title", "Song");
        state.replaceFromJson(update);
        assertEquals("Song", state.getTitle());
        assertEquals("", state.getArtist());
    }
}
