# Resolve ANDROID_HOME portably across macOS and Linux machines.
if [[ "$OSTYPE" == darwin* ]]; then
  export ANDROID_HOME="$HOME/Library/Android/sdk"
elif [[ -d "$HOME/Android/Sdk" ]]; then
  export ANDROID_HOME="$HOME/Android/Sdk"
elif [[ -d "/opt/android-sdk" ]]; then
  export ANDROID_HOME="/opt/android-sdk"
else
  export ANDROID_HOME="$HOME/Android/Sdk"
fi

export ANDROID_SDK_ROOT="$ANDROID_HOME"

for _android_bin in \
  "$ANDROID_HOME/cmdline-tools/latest/bin" \
  "$ANDROID_HOME/platform-tools" \
  "$ANDROID_HOME/emulator"; do
  if [[ -d "$_android_bin" && ":$PATH:" != *":$_android_bin:"* ]]; then
    export PATH="$PATH:$_android_bin"
  fi
done
unset _android_bin
