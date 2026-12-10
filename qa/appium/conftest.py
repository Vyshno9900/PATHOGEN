import os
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
    yield browser
    browser.quit()
