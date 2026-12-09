package com.capgo.mediasession;

import android.graphics.Bitmap;
import com.getcapacitor.JSObject;
import org.json.JSONObject;

public final class MediaMetadataState {

    private String title = "";
    private String artist = "";
    private String album = "";
    private Bitmap artwork;

    public void replaceFromCall(JSObject data) {
        replaceFromJson(data);
    }

    void replaceFromJson(JSONObject data) {
        title = optMetadataString(data, "title");
        artist = optMetadataString(data, "artist");
        album = optMetadataString(data, "album");
        artwork = null;
    }

    private static String optMetadataString(JSONObject data, String key) {
        if (data == null || !data.has(key) || data.isNull(key)) {
            return "";
        }
        String value = data.optString(key, "");
        return value == null ? "" : value;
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
