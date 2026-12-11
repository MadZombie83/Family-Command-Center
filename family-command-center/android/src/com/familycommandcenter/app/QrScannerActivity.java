package com.familycommandcenter.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Self-contained camera scanner; no camera images leave the device. */
@SuppressWarnings("deprecation")
public class QrScannerActivity extends Activity implements SurfaceHolder.Callback {
    public static final String RESULT_LINK = "fcc_qr_link";
    private static final int CAMERA_PERMISSION = 7;
    private final ExecutorService decoder = Executors.newSingleThreadExecutor();
    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private Camera camera;
    private SurfaceView preview;
    private TextView status;
    private Button permission, light;
    private volatile boolean active;
    private boolean decoding, mirror, torch;
    private int width, height, generation;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        cameraThread = new HandlerThread("fcc-qr-camera"); cameraThread.start();
        cameraHandler = new Handler(cameraThread.getLooper());
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(20), dp(24), dp(20), dp(20));
        layout.setBackgroundColor(Color.rgb(16, 27, 36));
        TextView title = text("Scan FCC QR code", 26); layout.addView(title);
        TextView hint = text("Point the camera at a server, invitation or TV QR code.", 17); layout.addView(hint);
        preview = new SurfaceView(this);
        layout.addView(preview, new LinearLayout.LayoutParams(-1, 0, 1));
        preview.getHolder().addCallback(this);
        status = text("Camera images stay on this device.", 16); layout.addView(status);
        permission = new Button(this); permission.setText("Allow camera");
        permission.setOnClickListener(v -> {
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera();
            else if (shouldShowRequestPermissionRationale(Manifest.permission.CAMERA)) requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION);
            else startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
        });
        permission.setVisibility(android.view.View.GONE); layout.addView(permission);
        light = new Button(this); light.setText("Turn on light"); light.setEnabled(false);
        light.setOnClickListener(v -> cameraHandler.post(this::toggleLight)); layout.addView(light);
        Button cancel = new Button(this); cancel.setText("Cancel"); cancel.setOnClickListener(v -> finish()); layout.addView(cancel);
        setContentView(layout);
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            permission.setVisibility(android.view.View.VISIBLE);
            requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION);
        }
    }

    private int dp(int value) { return (int)(value * getResources().getDisplayMetrics().density); }
    private TextView text(String value, int size) {
        TextView view = new TextView(this); view.setText(value); view.setTextColor(Color.WHITE); view.setTextSize(size);
        view.setPadding(0, dp(10), 0, dp(10)); view.setGravity(Gravity.CENTER); return view;
    }
    @Override protected void onResume() { super.onResume(); active = true; startCamera(); }
    @Override protected void onPause() { active = false; cameraHandler.post(this::stopCamera); super.onPause(); }
    @Override protected void onDestroy() { decoder.shutdownNow(); cameraThread.quitSafely(); super.onDestroy(); }
    @Override public void surfaceCreated(SurfaceHolder holder) { startCamera(); }
    @Override public void surfaceChanged(SurfaceHolder holder, int format, int w, int h) { startCamera(); }
    @Override public void surfaceDestroyed(SurfaceHolder holder) { cameraHandler.post(this::stopCamera); }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] grants) {
        super.onRequestPermissionsResult(request, names, grants);
        if (request != CAMERA_PERMISSION) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) {
            permission.setVisibility(android.view.View.GONE); startCamera();
        } else status.setText("Camera access is needed to scan. You can allow it in Android settings, or cancel and paste a link.");
    }

    private void startCamera() {
        cameraHandler.post(this::openCamera);
    }

    private void openCamera() {
        if (!active || camera != null || !preview.getHolder().getSurface().isValid() ||
            checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        try {
            runOnUiThread(() -> { permission.setVisibility(android.view.View.GONE); status.setText("Opening camera…"); });
            int count = Camera.getNumberOfCameras();
            if (count == 0) { runOnUiThread(() -> status.setText("This device has no camera. Cancel and paste the connection or invitation link.")); return; }
            int selected = 0;
            Camera.CameraInfo info = new Camera.CameraInfo();
            for (int i = 0; i < count; i++) {
                Camera.getCameraInfo(i, info);
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) { selected = i; break; }
            }
            Camera.getCameraInfo(selected, info); mirror = info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT;
            camera = Camera.open(selected);
            Camera.Parameters params = camera.getParameters();
            Camera.Size size = params.getPreviewSize();
            for (Camera.Size option : params.getSupportedPreviewSizes()) {
                if (option.width >= 640 && option.width <= 1280 && option.height <= 960) { size = option; break; }
            }
            params.setPreviewSize(size.width, size.height); params.setPreviewFormat(ImageFormat.NV21);
            List<String> focus = params.getSupportedFocusModes();
            if (focus != null && focus.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(params); width = size.width; height = size.height;
            int rotation = getWindowManager().getDefaultDisplay().getRotation();
            int degrees = rotation == Surface.ROTATION_90 ? 90 : rotation == Surface.ROTATION_180 ? 180 : rotation == Surface.ROTATION_270 ? 270 : 0;
            camera.setDisplayOrientation(mirror ? (360 - (info.orientation + degrees) % 360) % 360 : (info.orientation - degrees + 360) % 360);
            camera.setPreviewDisplay(preview.getHolder()); camera.startPreview();
            List<String> flash = params.getSupportedFlashModes();
            boolean hasLight = flash != null && flash.contains(Camera.Parameters.FLASH_MODE_TORCH);
            runOnUiThread(() -> { light.setEnabled(hasLight); status.setText("Hold the QR inside the camera view. Images stay on this device."); });
            nextFrame();
        } catch (Exception unavailable) {
            stopCamera();
            runOnUiThread(() -> { status.setText("Camera unavailable. Close other camera apps, then allow camera again or cancel and paste a link."); permission.setVisibility(android.view.View.VISIBLE); });
        }
    }

    private void nextFrame() {
        if (!active || camera == null || decoding || isFinishing()) return;
        decoding = true;
        final int current = generation, w = width, h = height;
        try {
            camera.setOneShotPreviewCallback((pixels, source) -> {
                if (!active || current != generation || decoder.isShutdown()) { decoding = false; return; }
                decoder.execute(() -> {
                    String raw = QrDecoder.decode(pixels, w, h, mirror);
                    ConnectionLink link = ConnectionLink.parse(raw);
                    cameraHandler.post(() -> {
                        if (!active || current != generation || isFinishing()) return;
                        decoding = false;
                        if (link != null) {
                            runOnUiThread(() -> { if (active && !isFinishing()) { setResult(RESULT_OK, new Intent().putExtra(RESULT_LINK, raw)); finish(); } });
                            stopCamera();
                        } else {
                            if (raw != null) runOnUiThread(() -> status.setText("That QR is not an FCC server, invitation or TV approval. Try another QR."));
                            cameraHandler.postDelayed(this::nextFrame, 180);
                        }
                    });
                });
            });
        } catch (RuntimeException closed) { decoding = false; }
    }

    private void toggleLight() {
        if (camera == null) return;
        try {
            Camera.Parameters params = camera.getParameters(); torch = !torch;
            params.setFlashMode(torch ? Camera.Parameters.FLASH_MODE_TORCH : Camera.Parameters.FLASH_MODE_OFF);
            camera.setParameters(params); String label = torch ? "Turn off light" : "Turn on light";
            runOnUiThread(() -> light.setText(label));
        } catch (RuntimeException unavailable) { runOnUiThread(() -> light.setEnabled(false)); }
    }
    private void stopCamera() {
        generation++; decoding = false; torch = false;
        if (camera != null) {
            try { camera.setPreviewCallback(null); camera.stopPreview(); } catch (RuntimeException ignored) {}
            try { camera.release(); } catch (RuntimeException ignored) {} camera = null;
        }
        if (light != null) runOnUiThread(() -> { light.setEnabled(false); light.setText("Turn on light"); });
    }
}
