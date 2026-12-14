package com.hooked.login

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

import com.hooked.R
import com.hooked.theme.HookedTheme

@Composable
fun AuthLayout(title: String, content: @Composable ColumnScope.() -> Unit) {
    val colors = HookedTheme.colors

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.canvas)
    ) {
        Waves(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .fillMaxHeight(1f / 3f)
        )
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 384.dp)
                    .fillMaxWidth()
                    .background(colors.surface, RoundedCornerShape(16.dp))
                    .border(1.dp, colors.line, RoundedCornerShape(16.dp))
                    .padding(32.dp)
            ) {
                HookedLogo()
                Spacer(Modifier.height(24.dp))
                Text(
                    title,
                    color = colors.text,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(16.dp))
                content()
            }
        }
    }
}

@Composable
fun AuthError(message: String) {
    Text(message, color = HookedTheme.colors.danger, fontSize = 14.sp)
    Spacer(Modifier.height(16.dp))
}

@Composable
fun AuthField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    isPassword: Boolean = false,
    hint: String? = null,
    error: String? = null,
) {
    val colors = HookedTheme.colors

    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, color = colors.text, fontSize = 14.sp, fontWeight = FontWeight.Medium)
        OutlinedTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = Modifier
                .fillMaxWidth()
                .semantics { contentDescription = label },
            singleLine = true,
            isError = error != null,
            shape = RoundedCornerShape(6.dp),
            textStyle = TextStyle(fontSize = 14.sp),
            keyboardOptions = KeyboardOptions(
                keyboardType = if (isPassword) KeyboardType.Password else KeyboardType.Email
            ),
            visualTransformation =
                if (isPassword) PasswordVisualTransformation() else VisualTransformation.None,
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = colors.text,
                unfocusedTextColor = colors.text,
                errorTextColor = colors.text,
                focusedContainerColor = colors.surface,
                unfocusedContainerColor = colors.surface,
                errorContainerColor = colors.surface,
                focusedBorderColor = colors.focus,
                unfocusedBorderColor = colors.border,
                errorBorderColor = colors.danger,
                cursorColor = colors.text,
                errorCursorColor = colors.text,
            )
        )
        when {
            error != null -> Text(error, color = colors.danger, fontSize = 12.sp)
            hint != null -> Text(hint, color = colors.muted, fontSize = 12.sp)
        }
    }
    Spacer(Modifier.height(16.dp))
}

@Composable
fun AuthButton(text: String, enabled: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(6.dp)
    ) {
        Text(text)
    }
}

@Composable
fun AuthLink(link: String, onClick: () -> Unit, prefix: String = "") {
    val linkStyle = SpanStyle(
        color = HookedTheme.colors.accent,
        fontWeight = FontWeight.Medium,
        textDecoration = TextDecoration.Underline
    )

    Spacer(Modifier.height(24.dp))
    Text(
        buildAnnotatedString {
            append(prefix)
            withLink(LinkAnnotation.Clickable(link, TextLinkStyles(linkStyle)) { onClick() }) {
                append(link)
            }
        },
        color = HookedTheme.colors.muted,
        fontSize = 14.sp
    )
}

@Composable
private fun HookedLogo() {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Image(
            bitmap = ImageBitmap.imageResource(R.drawable.logo),
            contentDescription = "Hooked logo",
            filterQuality = FilterQuality.High,
            modifier = Modifier.height(40.dp)
        )
        Text(
            "Hooked",
            color = HookedTheme.colors.text,
            fontSize = 24.sp,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
private fun Waves(modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(R.drawable.waves),
        contentDescription = null,
        contentScale = ContentScale.FillBounds,
        colorFilter = ColorFilter.tint(HookedTheme.colors.wave),
        modifier = modifier
    )
}
