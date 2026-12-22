use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use zip::ZipArchive;

use crate::error::{AppError, AppResult};

const DEFAULT_FILE_MAX_CHARS: usize = 24_000;
const DEFAULT_FOLDER_MAX_FILES: usize = 40;
const DEFAULT_FOLDER_MAX_CHARS: usize = 28_000;
const MAX_FILE_SIZE_BYTES: u64 = 15 * 1024 * 1024; // 15 MB
const DEFAULT_IMAGE_MAX_BYTES: usize = 15 * 1024 * 1024; // 15 MB
const MAX_IMAGE_MAX_BYTES: usize = 25 * 1024 * 1024; // 25 MB
const DEFAULT_TEXT_MAX_BYTES: usize = 5 * 1024 * 1024; // 5 MB
const MAX_TEXT_MAX_BYTES: usize = 15 * 1024 * 1024; // 15 MB
const ALLOWED_DROPPED_TEXT_EXTS: &[&str] = &[
    "md", "markdown", "txt", "mdx", "csv", "tsv", "json", "yaml", "yml", "html", "htm", "xml",
];
const MAX_FOLDER_DEPTH: usize = 5;
const BINARY_PROBE_BYTES: usize = 8 * 1024;
const PER_FILE_EXCERPT_CAP: usize = 4_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalContextAttachment {
    pub kind: String, // "local_file" | "local_folder"
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub size_label: String,
    pub file_count: Option<usize>,
    pub truncated: bool,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageFile {
    pub path: String,
    pub name: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTextFile {
    pub path: String,
    pub name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub content: String,
}

pub fn read_image_data_url(path: &Path, max_bytes: Option<usize>) -> AppResult<LocalImageFile> {
    let limit = max_bytes
        .filter(|&n| n > 0)
        .unwrap_or(DEFAULT_IMAGE_MAX_BYTES)
        .min(MAX_IMAGE_MAX_BYTES);

    if !path.is_file() {
        return Err(AppError::Validation(format!(
            "图片文件不存在或不是普通文件: {}",
            path.display()
        )));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => {
            return Err(AppError::Validation(
                "仅支持拖入常见图片格式（PNG/JPG/GIF/WebP/BMP/SVG/AVIF）".into(),
            ));
        }
    };

    let meta = fs::metadata(path)?;
    let size_bytes = meta.len();
    if size_bytes > limit as u64 {
        return Err(AppError::Validation(format!(
            "图片体积 ({}) 超过上限 ({})，无法直接读取",
            format_size_label(size_bytes),
            format_size_label(limit as u64)
        )));
    }

    let bytes = fs::read(path)?;
    if bytes.len() > limit {
        return Err(AppError::Validation(format!(
            "图片体积 ({}) 超过上限 ({})，无法直接读取",
            format_size_label(bytes.len() as u64),
            format_size_label(limit as u64)
        )));
    }

    let encoded = BASE64_STANDARD.encode(&bytes);
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    Ok(LocalImageFile {
        path: normalize_display_path(path),
        name,
        mime_type: mime.to_string(),
        size_bytes: bytes.len() as u64,
        data_url: format!("data:{mime};base64,{encoded}"),
    })
}

pub fn read_dropped_text_file(
    path: &Path,
    allowed_extensions: Option<&[String]>,
    max_bytes: Option<usize>,
) -> AppResult<LocalTextFile> {
    let limit = max_bytes
        .filter(|&n| n > 0)
        .unwrap_or(DEFAULT_TEXT_MAX_BYTES)
        .min(MAX_TEXT_MAX_BYTES);

    if !path.is_file() {
        return Err(AppError::Validation(format!(
            "文件不存在或不是普通文件: {}",
            path.display()
        )));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    if ext.is_empty() || !ALLOWED_DROPPED_TEXT_EXTS.contains(&ext.as_str()) {
        return Err(AppError::Validation(
            "仅支持拖入受支持的纯文本/Markdown 文件".into(),
        ));
    }

    if let Some(requested) = allowed_extensions {
        let normalized: Vec<String> = requested
            .iter()
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| !e.is_empty())
            .collect();
        if !normalized.is_empty() && !normalized.iter().any(|allowed| allowed == &ext) {
            return Err(AppError::Validation(format!(
                "不支持拖入 .{ext} 格式文件"
            )));
        }
    }

    let meta = fs::metadata(path)?;
    let size_bytes = meta.len();
    if size_bytes > limit as u64 {
        return Err(AppError::Validation(format!(
            "文件体积 ({}) 超过上限 ({})，无法直接导入",
            format_size_label(size_bytes),
            format_size_label(limit as u64)
        )));
    }

    let bytes = fs::read(path)?;
    if bytes.len() > limit {
        return Err(AppError::Validation(format!(
            "文件体积 ({}) 超过上限 ({})，无法直接导入",
            format_size_label(bytes.len() as u64),
            format_size_label(limit as u64)
        )));
    }

    let content = decode_text_bytes(&bytes)?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    Ok(LocalTextFile {
        path: normalize_display_path(path),
        name,
        extension: format!(".{ext}"),
        size_bytes: bytes.len() as u64,
        content,
    })
}

pub fn read_context_path(path: &Path, max_chars: Option<usize>) -> AppResult<LocalContextAttachment> {
    if !path.exists() {
        return Err(AppError::NotFound(format!(
            "路径不存在: {}",
            path.display()
        )));
    }
    if path.is_dir() {
        scan_context_folder(path, None, max_chars)
    } else {
        read_context_file(path, max_chars)
    }
}

pub fn read_context_file(path: &Path, max_chars: Option<usize>) -> AppResult<LocalContextAttachment> {
    if !path.exists() {
        return Err(AppError::NotFound(format!(
            "文件不存在: {}",
            path.display()
        )));
    }
    let meta = fs::metadata(path)?;
    if !meta.is_file() {
        return Err(AppError::Validation(format!(
            "目标路径不是文件: {}",
            path.display()
        )));
    }

    let size_bytes = meta.len();
    if size_bytes > MAX_FILE_SIZE_BYTES {
        return Err(AppError::Validation(format!(
            "文件体积 ({}) 超过 15 MB 上限，无法直接读取为上下文",
            format_size_label(size_bytes)
        )));
    }

    let limit = max_chars.filter(|&n| n > 0).unwrap_or(DEFAULT_FILE_MAX_CHARS);
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    let raw_text = if ext == "docx" {
        extract_docx_text(path)?
    } else {
        if is_known_binary_extension(&ext) {
            return Err(AppError::Validation(format!(
                "暂不支持读取 .{ext} 二进制文件作为文本上下文"
            )));
        }
        let bytes = fs::read(path)?;
        decode_text_bytes(&bytes)?
    };

    let (content, truncated) = truncate_chars(&raw_text, limit);

    Ok(LocalContextAttachment {
        kind: "local_file".to_string(),
        path: normalize_display_path(path),
        name,
        size_bytes,
        size_label: format_size_label(size_bytes),
        file_count: None,
        truncated,
        content,
    })
}

pub fn scan_context_folder(
    path: &Path,
    max_files: Option<usize>,
    max_chars: Option<usize>,
) -> AppResult<LocalContextAttachment> {
    if !path.exists() {
        return Err(AppError::NotFound(format!(
            "文件夹不存在: {}",
            path.display()
        )));
    }
    let meta = fs::metadata(path)?;
    if !meta.is_dir() {
        return Err(AppError::Validation(format!(
            "目标路径不是文件夹: {}",
            path.display()
        )));
    }

    let file_limit = max_files
        .filter(|&n| n > 0)
        .unwrap_or(DEFAULT_FOLDER_MAX_FILES);
    let char_limit = max_chars
        .filter(|&n| n > 0)
        .unwrap_or(DEFAULT_FOLDER_MAX_CHARS);

    let skip_dirs: HashSet<&'static str> = [
        ".git",
        "node_modules",
        "target",
        "dist",
        "build",
        ".next",
        ".venv",
        "__pycache__",
        ".uoffice-sync",
        ".svn",
        ".hg",
        ".idea",
        ".vscode",
        ".turbo",
        ".cache",
        "coverage",
    ]
    .into_iter()
    .collect();

    let mut tree_lines: Vec<String> = Vec::new();
    let mut candidate_files: Vec<(String, std::path::PathBuf, u64, u8)> = Vec::new();
    let mut total_size_bytes: u64 = 0;
    let mut total_seen_files: usize = 0;
    let mut hit_truncation = false;

    walk_folder(
        path,
        path,
        0,
        &skip_dirs,
        &mut tree_lines,
        &mut candidate_files,
        &mut total_size_bytes,
        &mut total_seen_files,
    )?;

    let root_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    // Prioritize documentation / markdown / source code files first, then alphabetical.
    candidate_files.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| a.0.cmp(&b.0)));

    if candidate_files.len() > file_limit {
        hit_truncation = true;
    }

    let mut out = String::new();
    out.push_str(&format!("# 目录结构：{root_name}\n\n```text\n"));
    let max_tree_lines = 200;
    for line in tree_lines.iter().take(max_tree_lines) {
        out.push_str(line);
        out.push('\n');
    }
    if tree_lines.len() > max_tree_lines {
        out.push_str(&format!(
            "... (其余 {} 项已省略)\n",
            tree_lines.len() - max_tree_lines
        ));
        hit_truncation = true;
    }
    out.push_str("```\n\n");

    let mut included_files = 0usize;
    let mut sections = String::new();

    for (rel_path, abs_path, size, _priority) in candidate_files.iter().take(file_limit) {
        if *size > MAX_FILE_SIZE_BYTES {
            continue;
        }
        let current_len = out.chars().count() + sections.chars().count();
        if current_len + 128 >= char_limit {
            hit_truncation = true;
            break;
        }

        let remaining = char_limit.saturating_sub(current_len + 96);
        let excerpt_budget = remaining.min(PER_FILE_EXCERPT_CAP);
        if excerpt_budget < 80 {
            hit_truncation = true;
            break;
        }

        let ext = abs_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();

        let text_opt = if ext == "docx" {
            extract_docx_text(abs_path).ok()
        } else if !is_known_binary_extension(&ext) {
            fs::read(abs_path)
                .ok()
                .and_then(|bytes| decode_text_bytes(&bytes).ok())
        } else {
            None
        };

        let Some(raw_text) = text_opt else {
            continue;
        };

        let (excerpt, file_truncated) = truncate_chars(raw_text.trim(), excerpt_budget);
        if file_truncated {
            hit_truncation = true;
        }

        let lang = fence_language(&ext);
        sections.push_str(&format!("## {rel_path}\n\n```{lang}\n{excerpt}\n```\n\n"));
        included_files += 1;
    }

    if !sections.is_empty() {
        out.push_str("# 关键文件内容摘录\n\n");
        out.push_str(&sections);
    }

    let (final_content, final_truncated) = truncate_chars(&out, char_limit);

    Ok(LocalContextAttachment {
        kind: "local_folder".to_string(),
        path: normalize_display_path(path),
        name: root_name,
        size_bytes: total_size_bytes,
        size_label: format_size_label(total_size_bytes),
        file_count: Some(included_files.max(total_seen_files.min(file_limit))),
        truncated: hit_truncation || final_truncated,
        content: final_content,
    })
}

#[allow(clippy::too_many_arguments)]
fn walk_folder(
    root: &Path,
    current: &Path,
    depth: usize,
    skip_dirs: &HashSet<&'static str>,
    tree_lines: &mut Vec<String>,
    candidate_files: &mut Vec<(String, std::path::PathBuf, u64, u8)>,
    total_size_bytes: &mut u64,
    total_seen_files: &mut usize,
) -> AppResult<()> {
    if depth > MAX_FOLDER_DEPTH {
        return Ok(());
    }

    let mut entries: Vec<_> = fs::read_dir(current)?.filter_map(|e| e.ok()).collect();
    entries.sort_by(|a, b| {
        let a_dir = a.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let b_dir = b.file_type().map(|t| t.is_dir()).unwrap_or(false);
        b_dir
            .cmp(&a_dir)
            .then_with(|| a.file_name().cmp(&b.file_name()))
    });

    let indent = "  ".repeat(depth);

    for entry in entries {
        let file_name = entry.file_name();
        let name = file_name.to_string_lossy();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }

        let entry_path = entry.path();
        if file_type.is_dir() {
            if skip_dirs.contains(name.as_ref()) || name.starts_with('.') {
                continue;
            }
            tree_lines.push(format!("{indent}{name}/"));
            if depth < MAX_FOLDER_DEPTH {
                walk_folder(
                    root,
                    &entry_path,
                    depth + 1,
                    skip_dirs,
                    tree_lines,
                    candidate_files,
                    total_size_bytes,
                    total_seen_files,
                )?;
            }
        } else if file_type.is_file() {
            if name.starts_with('.') && name != ".env.example" {
                continue;
            }
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            *total_size_bytes = total_size_bytes.saturating_add(size);
            *total_seen_files += 1;
            tree_lines.push(format!("{indent}{name} ({})", format_size_label(size)));

            let rel = entry_path
                .strip_prefix(root)
                .unwrap_or(&entry_path)
                .to_string_lossy()
                .replace('\\', "/");

            let ext = entry_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
                .unwrap_or_default();

            if !is_known_binary_extension(&ext) || ext == "docx" {
                let priority = file_priority(&name, &ext);
                candidate_files.push((rel, entry_path, size, priority));
            }
        }
    }

    Ok(())
}

fn file_priority(name: &str, ext: &str) -> u8 {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("readme") {
        return 100;
    }
    match ext {
        "md" | "markdown" | "txt" | "docx" => 90,
        "toml" | "json" | "yaml" | "yml" => 80,
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "java" | "sql" | "vue" | "svelte" => 70,
        "html" | "css" | "scss" | "xml" | "csv" | "sh" | "ps1" | "c" | "cpp" | "h" | "hpp" => 60,
        "log" | "ini" | "conf" | "cfg" | "env" => 50,
        _ => 30,
    }
}

fn fence_language(ext: &str) -> &str {
    match ext {
        "rs" => "rust",
        "ts" | "tsx" => "typescript",
        "js" | "jsx" | "mjs" | "cjs" => "javascript",
        "py" => "python",
        "md" | "markdown" => "markdown",
        "json" => "json",
        "toml" => "toml",
        "yaml" | "yml" => "yaml",
        "html" | "htm" => "html",
        "css" => "css",
        "sql" => "sql",
        "xml" => "xml",
        "sh" | "bash" => "bash",
        "ps1" => "powershell",
        "go" => "go",
        "java" => "java",
        _ => "",
    }
}

fn is_known_binary_extension(ext: &str) -> bool {
    matches!(
        ext,
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "bmp"
            | "ico"
            | "tiff"
            | "pdf"
            | "zip"
            | "rar"
            | "7z"
            | "tar"
            | "gz"
            | "bz2"
            | "xz"
            | "exe"
            | "dll"
            | "so"
            | "dylib"
            | "bin"
            | "o"
            | "a"
            | "lib"
            | "pdb"
            | "mp3"
            | "mp4"
            | "wav"
            | "flac"
            | "avi"
            | "mov"
            | "mkv"
            | "webm"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
            | "eot"
            | "db"
            | "sqlite"
            | "sqlite3"
            | "wasm"
            | "class"
            | "pyc"
            | "uop"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "doc"
    )
}

fn decode_text_bytes(bytes: &[u8]) -> AppResult<String> {
    if bytes.is_empty() {
        return Ok(String::new());
    }

    // Support UTF-16LE / UTF-16BE with BOM explicitly before NUL check.
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let mut units = Vec::with_capacity((bytes.len() - 2) / 2);
        for chunk in bytes[2..].chunks_exact(2) {
            units.push(u16::from_le_bytes([chunk[0], chunk[1]]));
        }
        return String::from_utf16(&units)
            .map_err(|_| AppError::Validation("UTF-16LE 文本解码失败".into()));
    }
    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let mut units = Vec::with_capacity((bytes.len() - 2) / 2);
        for chunk in bytes[2..].chunks_exact(2) {
            units.push(u16::from_be_bytes([chunk[0], chunk[1]]));
        }
        return String::from_utf16(&units)
            .map_err(|_| AppError::Validation("UTF-16BE 文本解码失败".into()));
    }

    let probe_len = bytes.len().min(BINARY_PROBE_BYTES);
    if bytes[..probe_len].contains(&0u8) {
        return Err(AppError::Validation(
            "检测到二进制文件，暂不支持直接作为文本上下文读取".into(),
        ));
    }

    let text = String::from_utf8(bytes.to_vec()).map_err(|_| {
        AppError::Validation("文件不是有效的 UTF-8 文本格式，暂不支持直接读取".into())
    })?;
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_string())
}

fn extract_docx_text(path: &Path) -> AppResult<String> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| AppError::Validation(format!("无法解析 DOCX 压缩包结构: {e}")))?;

    let mut xml_content = String::new();
    {
        let mut doc_xml = archive
            .by_name("word/document.xml")
            .map_err(|_| AppError::Validation("DOCX 文件缺少 word/document.xml 正文内容".into()))?;
        doc_xml.read_to_string(&mut xml_content)?;
    }

    Ok(parse_docx_xml_to_text(&xml_content))
}

fn parse_docx_xml_to_text(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len() / 3);
    let bytes = xml.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut in_text_elem = false;

    while i < len {
        if bytes[i] == b'<' {
            let start = i + 1;
            let mut end = start;
            while end < len && bytes[end] != b'>' {
                end += 1;
            }
            if end >= len {
                break;
            }
            let tag = xml[start..end].trim();
            let tag_name = tag
                .split(|c: char| c.is_ascii_whitespace() || c == '/')
                .next()
                .unwrap_or("");

            if tag.starts_with('/') {
                let closing = tag[1..].trim();
                if closing == "w:t" || closing == "t" {
                    in_text_elem = false;
                } else if closing == "w:p" || closing == "p" || closing == "w:tr" {
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                } else if closing == "w:tc" && !out.ends_with('\t') && !out.ends_with('\n') {
                    out.push('\t');
                }
            } else {
                let self_closing = tag.ends_with('/');
                match tag_name {
                    "w:t" | "t" if !self_closing => {
                        in_text_elem = true;
                    }
                    "w:tab" | "tab" => {
                        out.push('\t');
                    }
                    "w:br" | "br" | "w:cr" => {
                        out.push('\n');
                    }
                    _ => {}
                }
            }
            i = end + 1;
        } else {
            let start = i;
            while i < len && bytes[i] != b'<' {
                i += 1;
            }
            if in_text_elem {
                out.push_str(&decode_xml_entities(&xml[start..i]));
            }
        }
    }

    // Normalize line endings and trim trailing whitespace per line.
    let cleaned_lines: Vec<&str> = out.lines().map(|l| l.trim_end()).collect();
    cleaned_lines.join("\n").trim().to_string()
}

fn decode_xml_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '&' {
            if let Some(rel_semi) = chars[i + 1..].iter().position(|&c| c == ';') {
                let entity: String = chars[i + 1..i + 1 + rel_semi].iter().collect();
                let decoded = match entity.as_str() {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    s if s.starts_with("#x") || s.starts_with("#X") => {
                        u32::from_str_radix(&s[2..], 16).ok().and_then(char::from_u32)
                    }
                    s if s.starts_with('#') => s[1..].parse::<u32>().ok().and_then(char::from_u32),
                    _ => None,
                };
                if let Some(ch) = decoded {
                    out.push(ch);
                    i += rel_semi + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn truncate_chars(text: &str, max_chars: usize) -> (String, bool) {
    let mut iter = text.char_indices();
    if let Some((byte_idx, _)) = iter.nth(max_chars) {
        let mut out = text[..byte_idx].to_string();
        out.push_str("\n\n[... 内容已截断 ...]");
        (out, true)
    } else {
        (text.to_string(), false)
    }
}

pub fn format_size_label(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    if bytes < 1024 {
        format!("{bytes} B")
    } else if (bytes as f64) < MB {
        format!("{:.1} KB", (bytes as f64) / KB)
    } else {
        format!("{:.2} MB", (bytes as f64) / MB)
    }
}

fn normalize_display_path(path: &Path) -> String {
    let raw = path.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    raw
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use uuid::Uuid;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir()
            .join("uoffice-context-reader-tests")
            .join(format!("{label}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_markdown_and_truncate() {
        let dir = temp_dir("md");
        let file_path = dir.join("spec.md");
        fs::write(&file_path, "# 标题\n\n这是一段用于测试上下文读取的中文 Markdown 内容。").unwrap();

        let att = read_context_file(&file_path, Some(100)).unwrap();
        assert_eq!(att.kind, "local_file");
        assert_eq!(att.name, "spec.md");
        assert!(!att.truncated);
        assert!(att.content.contains("Markdown"));

        let truncated = read_context_file(&file_path, Some(8)).unwrap();
        assert!(truncated.truncated);
        assert!(truncated.content.contains("[... 内容已截断 ...]"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_docx_extracts_paragraphs_and_entities() {
        let dir = temp_dir("docx");
        let docx_path = dir.join("report.docx");
        let f = File::create(&docx_path).unwrap();
        let mut zip = ZipWriter::new(f);
        let opts = SimpleFileOptions::default();
        zip.start_file("word/document.xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
              <w:body>
                <w:p><w:r><w:t>第一段：Q3 &amp; Q4 汇报</w:t></w:r></w:p>
                <w:p><w:r><w:t>第二段：预算 &lt; 100万</w:t></w:r></w:p>
              </w:body>
            </w:document>"#
                .as_bytes(),
        )
        .unwrap();
        zip.finish().unwrap();

        let att = read_context_file(&docx_path, None).unwrap();
        assert_eq!(att.kind, "local_file");
        assert!(!att.truncated);
        assert!(att.content.contains("第一段：Q3 & Q4 汇报"));
        assert!(att.content.contains("第二段：预算 < 100万"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reject_binary_file() {
        let dir = temp_dir("bin");
        let bin_path = dir.join("blob.dat");
        fs::write(&bin_path, [0x89u8, 0x50, 0x4E, 0x47, 0x00, 0x01, 0x02]).unwrap();

        let err = read_context_file(&bin_path, None).unwrap_err();
        assert!(err.to_string().contains("二进制"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_folder_skips_noisy_dirs() {
        let dir = temp_dir("folder");
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::create_dir_all(dir.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(dir.join("src")).unwrap();

        fs::write(dir.join(".git/config"), "secret git config").unwrap();
        fs::write(dir.join("node_modules/pkg/index.js"), "ignored module").unwrap();
        fs::write(dir.join("README.md"), "# Universal Office\nHello").unwrap();
        fs::write(dir.join("src/main.rs"), "fn main() { println!(\"ok\"); }").unwrap();

        let att = scan_context_folder(&dir, Some(10), Some(10_000)).unwrap();
        assert_eq!(att.kind, "local_folder");
        assert!(att.content.contains("README.md"));
        assert!(att.content.contains("src/main.rs"));
        assert!(!att.content.contains("node_modules"));
        assert!(!att.content.contains("secret git config"));
        assert_eq!(att.file_count, Some(2));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_image_data_url_reads_png_and_encodes_base64() {
        let dir = temp_dir("img-png");
        let img_path = dir.join("Sample.PNG");
        let png_bytes: &[u8] = &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01];
        fs::write(&img_path, png_bytes).unwrap();

        let img = read_image_data_url(&img_path, None).unwrap();
        assert_eq!(img.name, "Sample.PNG");
        assert_eq!(img.mime_type, "image/png");
        assert_eq!(img.size_bytes, png_bytes.len() as u64);
        assert_eq!(
            img.data_url,
            format!("data:image/png;base64,{}", BASE64_STANDARD.encode(png_bytes))
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_image_data_url_rejects_invalid_extension() {
        let dir = temp_dir("img-invalid-ext");
        let txt_path = dir.join("note.txt");
        fs::write(&txt_path, b"not an image").unwrap();

        let err = read_image_data_url(&txt_path, None).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
        assert!(err
            .to_string()
            .contains("仅支持拖入常见图片格式（PNG/JPG/GIF/WebP/BMP/SVG/AVIF）"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_image_data_url_rejects_oversized_file() {
        let dir = temp_dir("img-oversized");
        let img_path = dir.join("large.webp");
        fs::write(&img_path, vec![0x42u8; 64]).unwrap();

        let err = read_image_data_url(&img_path, Some(32)).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
        assert!(err.to_string().contains("超过上限"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_dropped_text_file_reads_markdown_and_strips_bom() {
        let dir = temp_dir("text-md");
        let md_path = dir.join("Weekly.MD");
        fs::write(&md_path, "\u{feff}# 周报\n\n- 完成拖放导入").unwrap();

        let exts = vec![".md".to_string(), ".markdown".to_string(), ".txt".to_string()];
        let file = read_dropped_text_file(&md_path, Some(&exts), None).unwrap();
        assert_eq!(file.name, "Weekly.MD");
        assert_eq!(file.extension, ".md");
        assert_eq!(file.content, "# 周报\n\n- 完成拖放导入");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_dropped_text_file_rejects_disallowed_extension() {
        let dir = temp_dir("text-disallowed-ext");
        let json_path = dir.join("config.json");
        fs::write(&json_path, r#"{"ok":true}"#).unwrap();

        let exts = vec![".md".to_string(), ".txt".to_string()];
        let err = read_dropped_text_file(&json_path, Some(&exts), None).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
        assert!(err.to_string().contains(".json"));

        let exe_path = dir.join("demo.exe");
        fs::write(&exe_path, b"not text").unwrap();
        let err2 = read_dropped_text_file(&exe_path, None, None).unwrap_err();
        assert!(matches!(err2, AppError::Validation(_)));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_dropped_text_file_rejects_oversized_and_binary_file() {
        let dir = temp_dir("text-oversized-binary");
        let big_path = dir.join("big.md");
        fs::write(&big_path, vec![b'a'; 128]).unwrap();
        let err = read_dropped_text_file(&big_path, None, Some(32)).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
        assert!(err.to_string().contains("超过上限"));

        let bin_path = dir.join("fake.md");
        fs::write(&bin_path, &[0x00, 0x01, 0x02, 0x03]).unwrap();
        let err_bin = read_dropped_text_file(&bin_path, None, None).unwrap_err();
        assert!(matches!(err_bin, AppError::Validation(_)));

        let _ = fs::remove_dir_all(&dir);
    }
}
