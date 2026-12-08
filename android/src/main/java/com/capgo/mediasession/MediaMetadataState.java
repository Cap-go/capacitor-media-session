package com.capgo.mediasession;

import android.graphics.Bitmap;
import com.getcapacitor.JSObject;

public final class MediaMetadataState {

    private String title = "";
    private String artist = "";
    private String album = "";
    private Bitmap artwork;

    public void replaceFromCall(JSObject data) {
        title = data.has("title") ? data.getString("title", "") : "";
        artist = data.has("artist") ? data.getString("artist", "") : "";
        album = data.has("album") ? data.getString("album", "") : "";
        artwork = null;
    }

    public void setArtwork(Bitmap artwork) {
        this.artwork = artwork;
    }

    public String getTitle() {
        return title;
    }

    public String getArtist() {
        return artist;
    }

    public String getAlbum() {
        return album;
    }

    public Bitmap getArtwork() {
        return artwork;
    }
}
