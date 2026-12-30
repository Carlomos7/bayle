//! Errors as the interface receives them: `{code, message, details}`.

use serde::Serialize;
use serde_json::Value;

/// What a rejected command gives JS.
#[derive(Debug, Serialize, PartialEq)]
pub struct UiError {
    pub code: String,
    pub message: String,
    pub details: Value,
}

impl UiError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: Value::Null,
        }
    }

    pub fn gateway(message: impl ToString) -> Self {
        Self::new("gateway_error", message.to_string())
    }
}
