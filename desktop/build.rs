use std::env;
use std::fs::File;
use std::io::BufWriter;
use std::path::PathBuf;

// Exact paper-office folder mark colors from web/index.html & web/app.css.
const FILL: [f32; 4] = [
    0xe2 as f32 / 255.0,
    0xa7 as f32 / 255.0,
    0x2e as f32 / 255.0,
    1.0,
];
const STROKE: [f32; 4] = [
    0x1d as f32 / 255.0,
    0x25 as f32 / 255.0,
    0x23 as f32 / 255.0,
    1.0,
];

// Polygon approximation of the folder silhouette in 24x24 viewBox:
// M3 6.5 h6 l2 2.2 H21 V19 a1.5 1.5 0 0 1 -1.5 1.5 h-15 A1.5 1.5 0 0 1 3 19 Z
fn folder_polygon() -> Vec<(f32, f32)> {
    let mut pts = Vec::with_capacity(32);
    pts.push((3.0, 6.5));
    pts.push((9.0, 6.5));
    pts.push((11.0, 8.7));
    pts.push((21.0, 8.7));
    pts.push((21.0, 19.0));
    // Bottom-right rounded corner centered at (19.5, 19.0), radius 1.5.
    for i in 1..=6 {
        let a = (i as f32 / 6.0) * std::f32::consts::FRAC_PI_2;
        pts.push((19.5 + 1.5 * a.cos(), 19.0 + 1.5 * a.sin()));
    }
    pts.push((4.5, 20.5));
    // Bottom-left rounded corner centered at (4.5, 19.0), radius 1.5.
    for i in 1..=6 {
        let a = std::f32::consts::FRAC_PI_2 + (i as f32 / 6.0) * std::f32::consts::FRAC_PI_2;
        pts.push((4.5 + 1.5 * a.cos(), 19.0 + 1.5 * a.sin()));
    }
    pts
}

fn dist_to_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let abx = bx - ax;
    let aby = by - ay;
    let len_sq = abx * abx + aby * aby;
    if len_sq <= 1e-8 {
        return ((px - ax).powi(2) + (py - ay).powi(2)).sqrt();
    }
    let t = (((px - ax) * abx + (py - ay) * aby) / len_sq).clamp(0.0, 1.0);
    let cx = ax + t * abx;
    let cy = ay + t * aby;
    ((px - cx).powi(2) + (py - cy).powi(2)).sqrt()
}

fn point_in_polygon(px: f32, py: f32, poly: &[(f32, f32)]) -> bool {
    let mut inside = false;
    let n = poly.len();
    let mut j = n - 1;
    for i in 0..n {
        let (xi, yi) = poly[i];
        let (xj, yj) = poly[j];
        let intersects = ((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi);
        if intersects {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn dist_to_polygon_edges(px: f32, py: f32, poly: &[(f32, f32)]) -> f32 {
    let mut min_d = f32::MAX;
    let n = poly.len();
    for i in 0..n {
        let (ax, ay) = poly[i];
        let (bx, by) = poly[(i + 1) % n];
        let d = dist_to_segment(px, py, ax, ay, bx, by);
        if d < min_d {
            min_d = d;
        }
    }
    min_d
}

fn blend_over(dst: [f32; 4], src: [f32; 4]) -> [f32; 4] {
    let sa = src[3];
    let da = dst[3];
    let out_a = sa + da * (1.0 - sa);
    if out_a <= 1e-6 {
        return [0.0; 4];
    }
    [
        (src[0] * sa + dst[0] * da * (1.0 - sa)) / out_a,
        (src[1] * sa + dst[1] * da * (1.0 - sa)) / out_a,
        (src[2] * sa + dst[2] * da * (1.0 - sa)) / out_a,
        out_a,
    ]
}

fn render_icon(size: u32) -> Vec<u8> {
    let poly = folder_polygon();
    let samples = if size <= 48 { 4 } else { 2 };
    let inv_samples = 1.0 / (samples * samples) as f32;
    let half_stroke = 0.9; // SVG stroke-width="1.8"
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);

    for y in 0..size {
        for x in 0..size {
            let mut acc = [0.0f32; 4];
            for sy in 0..samples {
                for sx in 0..samples {
                    let fx = (x as f32 + (sx as f32 + 0.5) / samples as f32) / size as f32 * 24.0;
                    let fy = (y as f32 + (sy as f32 + 0.5) / samples as f32) / size as f32 * 24.0;
                    let mut c = [0.0f32; 4];
                    if point_in_polygon(fx, fy, &poly) {
                        c = FILL;
                    }
                    let edge_d = dist_to_polygon_edges(fx, fy, &poly);
                    let fold_d = dist_to_segment(fx, fy, 3.0, 10.5, 21.0, 10.5);
                    if edge_d <= half_stroke || fold_d <= half_stroke {
                        c = blend_over(c, STROKE);
                    }
                    // Accumulate premultiplied RGBA for clean anti-aliasing.
                    acc[0] += c[0] * c[3];
                    acc[1] += c[1] * c[3];
                    acc[2] += c[2] * c[3];
                    acc[3] += c[3];
                }
            }
            let a = (acc[3] * inv_samples).clamp(0.0, 1.0);
            let (r, g, b) = if a > 1e-5 {
                (
                    (acc[0] * inv_samples / a).clamp(0.0, 1.0),
                    (acc[1] * inv_samples / a).clamp(0.0, 1.0),
                    (acc[2] * inv_samples / a).clamp(0.0, 1.0),
                )
            } else {
                (0.0, 0.0, 0.0)
            };
            rgba.push((r * 255.0).round() as u8);
            rgba.push((g * 255.0).round() as u8);
            rgba.push((b * 255.0).round() as u8);
            rgba.push((a * 255.0).round() as u8);
        }
    }
    rgba
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));

    // 1. Multi-size ICO (16, 32, 48, 256)
    let mut icon_dir = ico::IconDir::new(ico::ResourceType::Icon);
    for size in [16u32, 32, 48, 256] {
        let rgba = render_icon(size);
        let img = ico::IconImage::from_rgba_data(size, size, rgba);
        let entry = ico::IconDirEntry::encode(&img).expect("encode icon entry");
        icon_dir.add_entry(entry);
    }
    let ico_path = out_dir.join("handoffice.ico");
    let ico_file = File::create(&ico_path).expect("create handoffice.ico");
    icon_dir
        .write(BufWriter::new(ico_file))
        .expect("write handoffice.ico");

    // 2. 64x64 PNG
    let png_size = 64u32;
    let png_rgba = render_icon(png_size);
    let png_path = out_dir.join("handoffice.png");
    let png_file = File::create(&png_path).expect("create handoffice.png");
    let mut encoder = png::Encoder::new(BufWriter::new(png_file), png_size, png_size);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().expect("write png header");
    writer.write_image_data(&png_rgba).expect("write png data");
    drop(writer);

    // 3. Raw 32x32 RGBA for tray-icon (no runtime image decoder needed).
    let tray_rgba = render_icon(32);
    let tray_path = out_dir.join("tray_rgba.bin");
    std::fs::write(&tray_path, &tray_rgba).expect("write tray_rgba.bin");

    // 4. Embed icon resource ID 1 on Windows (GPUI loads resource ID 1 automatically).
    #[cfg(target_os = "windows")]
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let ico_str = ico_path.to_string_lossy().replace('\\', "/");
        let rc_path = out_dir.join("app.rc");
        let rc_contents = format!("1 ICON \"{ico_str}\"\n");
        std::fs::write(&rc_path, rc_contents).expect("write app.rc");
        embed_resource::compile(&rc_path, embed_resource::NONE)
            .manifest_optional()
            .expect("compile Windows resource");
    }
}
