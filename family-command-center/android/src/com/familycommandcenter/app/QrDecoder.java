package com.familycommandcenter.app;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.EnumMap;
import java.util.Map;

/** Local luminance decoding. Frames and decoded links are never uploaded or saved. */
public final class QrDecoder {
    private QrDecoder() {}
    public static String decode(byte[] pixels, int width, int height, boolean mirror) {
        if (pixels == null || width < 1 || height < 1 || width > 4096 || height > 4096 || pixels.length < (long)width * height) return null;
        try {
            PlanarYUVLuminanceSource source = new PlanarYUVLuminanceSource(pixels, width, height, 0, 0, width, height, mirror);
            Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
            hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
            return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)), hints).getText();
        } catch (Exception noCode) { return null; }
    }
}
