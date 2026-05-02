from setuptools import setup

setup(
    name="webhook-engine-sdk",
    version="1.0.0",
    description="Python client SDK for Webhook Engine",
    py_modules=["webhook_engine"],
    python_requires=">=3.10",
    install_requires=[
        "requests>=2.28.0",
    ],
    classifiers=[
        "Programming Language :: Python :: 3",
        "License :: OSI Approved :: MIT License",
        "Operating System :: OS Independent",
    ],
)
