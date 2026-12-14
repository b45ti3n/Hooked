# syntax=docker/dockerfile:1

# ---- Build stage: the Android SDK and the debug APK ----
# Always amd64: Google publishes the SDK's Linux build tools for it only.
# JDK 25 is the one gradle/gradle-daemon-jvm.properties asks for.
FROM --platform=linux/amd64 eclipse-temurin:25-jdk AS build

ENV ANDROID_HOME=/opt/android-sdk
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl unzip \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSLo /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-14742923_latest.zip \
    && mkdir -p $ANDROID_HOME/cmdline-tools \
    && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools \
    && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
    && rm /tmp/tools.zip \
    && yes | $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager --licenses > /dev/null \
    && $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager "platforms;android-37.0" "build-tools;37.0.0" > /dev/null

WORKDIR /app
COPY . .

# Compiled into the app, like VITE_API_BASE_URL in the web client.
ARG SERVER_URL=http://10.0.2.2:8080

# /root/.android keeps the debug signing key, so a new APK installs over the previous one.
RUN --mount=type=cache,id=gradle,target=/root/.gradle \
    --mount=type=cache,id=android-debug-key,target=/root/.android \
    ./gradlew --no-daemon assembleDebug -PserverUrl="$SERVER_URL"

# ---- Runtime stage: puts the APK in the volume the web client serves, then exits ----
FROM alpine:3.22 AS runtime
COPY --from=build /app/app/build/outputs/apk/debug/app-debug.apk /client.apk
CMD ["cp", "/client.apk", "/apk/client.apk"]
