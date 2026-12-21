use office_core::{AppError, OfficeCore};
use tauri::http::{header, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext};

pub fn handle_uplugin_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let Some((plugin_id, rel_path)) = parse_uplugin_uri(request.uri()) else {
        return text_response(StatusCode::BAD_REQUEST, "Malformed uplugin:// URI");
    };

    let core = ctx.app_handle().state::<OfficeCore>();
    match core.resolve_plugin_asset(&plugin_id, &rel_path) {
        Ok(asset) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, asset.mime_type)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::CACHE_CONTROL, "no-cache")
            .body(asset.bytes)
            .unwrap_or_else(|_| text_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error")),
        Err(err) => {
            let status = match err {
                AppError::NotFound(_) => StatusCode::NOT_FOUND,
                AppError::PathTraversal(_) | AppError::PermissionDenied(_) => StatusCode::FORBIDDEN,
                AppError::Validation(_) => StatusCode::BAD_REQUEST,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            text_response(status, &err.to_string())
        }
    }
}

fn parse_uplugin_uri(uri: &tauri::http::Uri) -> Option<(String, String)> {
    let raw_path = percent_decode(uri.path())?;
    let host = uri.host();

    match host {
        // Windows WebView2 rewrites custom schemes to http://uplugin.localhost/<plugin_id>/<asset>
        Some(h) if h.eq_ignore_ascii_case("uplugin.localhost") || h.eq_ignore_ascii_case("localhost") => {
            let trimmed = raw_path.trim_start_matches('/');
            let (plugin_id, rel_path) = trimmed.split_once('/')?;
            Some((plugin_id.to_string(), rel_path.to_string()))
        }
        // Standard uplugin://<plugin_id>/<asset>
        Some(plugin_id) if !plugin_id.is_empty() => {
            let rel_path = raw_path.trim_start_matches('/');
            if rel_path.is_empty() {
                return None;
            }
            Some((plugin_id.to_string(), rel_path.to_string()))
        }
        _ => {
            let trimmed = raw_path.trim_start_matches('/');
            let (plugin_id, rel_path) = trimmed.split_once('/')?;
            Some((plugin_id.to_string(), rel_path.to_string()))
        }
    }
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = from_hex(bytes[i + 1])?;
            let lo = from_hex(bytes[i + 2])?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn from_hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn text_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}
