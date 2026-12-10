import os
import subprocess
from pathlib import Path
import pytest
from appium import webdriver
from appium.options.android import UiAutomator2Options


@pytest.fixture(scope="session")
def driver():
    options = UiAutomator2Options()
    options.platform_name = "Android"
    options.automation_name = "UiAutomator2"
    options.device_name = os.getenv("ANDROID_DEVICE", "emulator-5554")
    options.app_package = "org.pathogenatlas.mobile"
    options.app_activity = ".MainActivity"
    options.no_reset = True
    options.new_command_timeout = 120
    browser = webdriver.Remote(os.getenv("APPIUM_URL", "http://127.0.0.1:4723"), options=options)
    try:
        subprocess.run(["adb", "shell", "am", "start", "-W",
                        "-a", "android.intent.action.VIEW", "-d", "pathogenatlas://analyze",
                        "org.pathogenatlas.mobile"], check=True, timeout=30)
        yield browser
    finally:
        output = Path("qa-results/appium")
        output.mkdir(parents=True, exist_ok=True)
        try:
            (output / "screen.xml").write_text(browser.page_source, encoding="utf-8")
            browser.save_screenshot(str(output / "screen.png"))
            with (output / "android.log").open("w", encoding="utf-8") as log:
                subprocess.run(["adb", "logcat", "-d", "-s", "ReactNativeJS", "AndroidRuntime"], stdout=log, timeout=30)
        finally:
            browser.quit()
